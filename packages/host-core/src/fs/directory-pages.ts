import {
  FS_PAGE_DEFAULT,
  FS_PAGE_MAX,
  type FsFilter,
  type FsPage,
  type FsSort,
} from '@openatelier/protocol';
import { z } from 'zod';
import { mapConcurrently } from './concurrency.ts';
import { waitUnlessAborted } from './deadline.ts';
import type { DirectoryCache, DirectorySnapshot } from './directory-cache.ts';
import type { FileSystem, SnapshotEntry } from './directory-snapshot.ts';
import { compareEntries, DEFAULT_ORDER, needsDetails } from './entry-order.ts';
import { invalidArgument } from './fs-errors.ts';
import { normalizeAbsolutePath, parentOf, segmentsOf, type PathRules } from './host-paths.ts';
import { detailsOf, listedEntryOf, type EntryDetails } from './listed-entry.ts';
import { firstSorted, sortInSlices, type Compare } from './sorting.ts';

/**
 * 列一个目录的一页：`fs.list` 的入参。筛选里只要目录时指向目录的链接也算，应用包算文件；扩展名不分大小写、
 * 带不带点都行，目录不受它影响；名字筛选不分大小写。
 */
export interface ListQuery {
  readonly path: string;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly sort?: FsSort | undefined;
  readonly showHidden?: boolean | undefined;
  readonly filter?: FsFilter | undefined;
}

interface CursorPosition {
  readonly snapshotId: string;
  readonly offset: number;
}

const cursorSchema = z.object({
  snapshotId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  viewKey: z.string(),
});

// 取文件信息限并发：读盘的线程池只有 4 个线程，别人也要用
const DETAILS_CONCURRENCY = 16;

/** 一份读取结果按一组排序和筛选挑出来的项。 */
interface DirectoryView {
  /** 满足筛选的项，还没排。 */
  readonly matching: readonly SnapshotEntry[];
  readonly compare: Compare<SnapshotEntry>;
  /** 不显示隐藏文件时被藏掉、其余筛选都满足的项数：打开显示隐藏文件，列表正好多出这么多项。 */
  readonly hiddenCount: number;
  /** 全部排好的：第一次翻到第一页以外才排，几个请求共用这一次。 */
  sorted: Promise<SnapshotEntry[]> | undefined;
}

/** 一页从哪项开始、要几项。 */
interface PageRange {
  readonly offset: number;
  readonly limit: number;
}

interface NormalizedFilter {
  readonly isShowingHidden: boolean;
  readonly shouldKeepFolders: boolean;
  readonly shouldKeepFiles: boolean;
  readonly extensions: ReadonlySet<string> | undefined;
  readonly query: string;
}

function comparable(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

function normalizeFilter(query: ListQuery): NormalizedFilter {
  const { filter } = query;
  const kinds = filter?.kinds;
  const extensions = filter?.extensions;
  const hasExtensions = extensions !== undefined && extensions.length > 0;
  return {
    isShowingHidden: query.showHidden === true,
    shouldKeepFolders: kinds === undefined || kinds.includes('dir'),
    shouldKeepFiles: kinds === undefined || kinds.includes('file'),
    extensions: hasExtensions
      ? new Set(extensions.map((extension) => comparable(extension.replace(/^\./u, ''))))
      : undefined,
    query: comparable(filter?.query ?? ''),
  };
}

// 隐藏与否不在这里看：被藏掉的项要另外数出来
function matchesKindAndName(entry: SnapshotEntry, filter: NormalizedFilter): boolean {
  if (entry.isFolder ? !filter.shouldKeepFolders : !filter.shouldKeepFiles) {
    return false;
  }
  const isFilteredOutByExtension =
    !entry.isFolder && filter.extensions !== undefined && !filter.extensions.has(entry.extension);
  if (isFilteredOutByExtension) {
    return false;
  }
  return filter.query === '' || comparable(entry.name).includes(filter.query);
}

// 游标只认同一个目录、同样的排序和筛选；换了参数还拿旧游标来是调用方的错
function viewKeyOf(path: string, query: ListQuery): string {
  const filter = normalizeFilter(query);
  const order = query.sort ?? DEFAULT_ORDER;
  return JSON.stringify([
    path,
    order.by,
    order.dir,
    filter.isShowingHidden,
    filter.shouldKeepFolders,
    filter.shouldKeepFiles,
    [...(filter.extensions ?? [])].toSorted(),
    filter.query,
  ]);
}

function encodeCursor(position: CursorPosition, viewKey: string): string {
  return Buffer.from(JSON.stringify({ ...position, viewKey })).toString('base64url');
}

function decodeCursor(cursor: string, viewKey: string): CursorPosition {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    // 解不开就是不认识的游标，下面统一报
    decoded = undefined;
  }
  const parsed = cursorSchema.safeParse(decoded);
  if (!parsed.success) {
    throw invalidArgument('不认识这个游标');
  }
  if (parsed.data.viewKey !== viewKey) {
    throw invalidArgument('游标是别的目录、别的排序或筛选的，从第一页重新读');
  }
  return { snapshotId: parsed.data.snapshotId, offset: parsed.data.offset };
}

/**
 * 列目录：读取结果来自 {@link DirectoryCache}，在上面筛选、排序、分页。同一份读取结果、同样的参数只筛一次、排一次。
 * 当前页的每一项再取修改时间、大小，查读不读得了。
 */
export class DirectoryPages {
  private readonly cache: DirectoryCache;
  private readonly fileSystem: FileSystem;
  private readonly rules: PathRules;
  private readonly views = new WeakMap<DirectorySnapshot, Map<string, DirectoryView>>();
  private readonly sortDetails = new WeakMap<DirectorySnapshot, Map<string, EntryDetails>>();

  constructor(parts: {
    readonly cache: DirectoryCache;
    readonly fileSystem: FileSystem;
    readonly rules: PathRules;
  }) {
    this.cache = parts.cache;
    this.fileSystem = parts.fileSystem;
    this.rules = parts.rules;
  }

  /**
   * 列一页。游标指着的读取结果过期了，就重读目录、从原来的位置接着往下。
   * @throws `RemoteError`：路径不是绝对路径、游标不对 `INVALID_INPUT`，以及 {@link DirectoryCache.open} 的那些
   */
  async list(query: ListQuery, signal: AbortSignal): Promise<FsPage> {
    const path = normalizeAbsolutePath(query.path, this.rules);
    const viewKey = viewKeyOf(path, query);
    const position = query.cursor === undefined ? undefined : decodeCursor(query.cursor, viewKey);
    const remembered = position === undefined ? undefined : this.cache.find(position.snapshotId);
    const snapshot = remembered ?? (await this.cache.open(path, signal));
    const view = await this.viewOf(snapshot, { query, viewKey }, signal);
    const offset = position?.offset ?? 0;
    const limit = Math.min(query.limit ?? FS_PAGE_DEFAULT, FS_PAGE_MAX);
    const pageEntries = await this.pageOf(view, { offset, limit }, signal);
    const entries = await mapConcurrently(
      pageEntries,
      { concurrency: DETAILS_CONCURRENCY, signal },
      async (entry) => {
        const entryPath = this.rules.path.join(path, entry.name);
        return listedEntryOf(entryPath, entry, await detailsOf(entryPath, entry, this.fileSystem));
      },
    );
    const end = offset + pageEntries.length;
    return {
      path,
      segments: segmentsOf(path, this.rules),
      parent: parentOf(path, this.rules),
      entries,
      total: view.matching.length,
      hiddenCount: view.hiddenCount,
      nextCursor:
        end < view.matching.length
          ? encodeCursor({ snapshotId: snapshot.id, offset: end }, viewKey)
          : null,
    };
  }

  // 第一页只挑出最前面的几项：10 万项排完整个目录要一百毫秒上下，挑只扫一遍（需求 0031 实测）。翻到后面的页
  // 才排全部、记在这份视图上；排序只占 CPU、不碰盘，几个请求共用，谁取消了只是自己不再等
  private async pageOf(
    view: DirectoryView,
    range: PageRange,
    signal: AbortSignal,
  ): Promise<readonly SnapshotEntry[]> {
    const isUnsortedFirstPage = range.offset === 0 && view.sorted === undefined;
    if (isUnsortedFirstPage) {
      return firstSorted(view.matching, range.limit, view.compare);
    }
    view.sorted ??= sortInSlices(view.matching, view.compare);
    const sorted = await waitUnlessAborted(view.sorted, signal);
    return sorted.slice(range.offset, range.offset + range.limit);
  }

  private async viewOf(
    snapshot: DirectorySnapshot,
    request: { readonly query: ListQuery; readonly viewKey: string },
    signal: AbortSignal,
  ): Promise<DirectoryView> {
    const views = this.views.get(snapshot) ?? new Map<string, DirectoryView>();
    this.views.set(snapshot, views);
    const cached = views.get(request.viewKey);
    if (cached !== undefined) {
      return cached;
    }
    const order = request.query.sort ?? DEFAULT_ORDER;
    const filter = normalizeFilter(request.query);
    const matching: SnapshotEntry[] = [];
    let hiddenCount = 0;
    for (const entry of snapshot.entries) {
      if (!matchesKindAndName(entry, filter)) {
        continue;
      }
      if (entry.isHidden && !filter.isShowingHidden) {
        hiddenCount += 1;
      } else {
        matching.push(entry);
      }
    }
    const view: DirectoryView = {
      matching: needsDetails(order)
        ? await this.withSortDetails(snapshot, matching, signal)
        : matching,
      compare: (left, right) => compareEntries(order, left, right),
      hiddenCount,
      sorted: undefined,
    };
    views.set(request.viewKey, view);
    return view;
  }

  // 按修改时间、大小排要每一项的信息：取一次记在这份读取结果上，换个方向、换页不再取
  private async withSortDetails(
    snapshot: DirectorySnapshot,
    entries: readonly SnapshotEntry[],
    signal: AbortSignal,
  ): Promise<SnapshotEntry[]> {
    const known = this.sortDetails.get(snapshot) ?? new Map<string, EntryDetails>();
    this.sortDetails.set(snapshot, known);
    const missing = entries.filter((entry) => !known.has(entry.name));
    const fetched = await mapConcurrently(
      missing,
      { concurrency: DETAILS_CONCURRENCY, signal },
      (entry) => detailsOf(this.rules.path.join(snapshot.path, entry.name), entry, this.fileSystem),
    );
    missing.forEach((entry, index) =>
      known.set(entry.name, fetched[index] ?? { isReadable: false }),
    );
    return entries.map((entry) => {
      const details = known.get(entry.name);
      return { ...entry, mtimeMs: details?.mtimeMs, size: details?.size };
    });
  }
}
