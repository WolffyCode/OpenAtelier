import type { HostTimers } from '../timers.ts';
import type { Dirent, Stats } from 'node:fs';
import { FS_SUGGEST_DEFAULT, FS_SUGGEST_MAX, type FsSuggestion } from '@openatelier/protocol';
import { createCallLimiter, SharedCalls } from './concurrency.ts';
import type { FileSystem } from './directory-snapshot.ts';
import type { PathRules } from './host-paths.ts';
import {
  isPathInsideRoot,
  planQuery,
  relativeToRoot,
  searchRootOf,
  type QueryPlan,
} from './suggestion-query.ts';
import {
  isConfidentRank,
  matchPositions,
  NO_MATCH_TIER,
  rankPathMatch,
  rankTextMatch,
  type RankFields,
} from './suggestion-rank.ts';

// 照内部引擎的目录建议（directory-suggestions.ts）在「添加项目」里的用法：在主目录下一层一层轮着往下找，
// 名字模糊匹配，跳过点开头的和构建产物目录；扫够一定数量、已经有够好的结果就停。

/** 一次建议的请求。 */
export interface SuggestQuery {
  readonly input: string;
  /** 要目录还是文件，默认只要目录。 */
  readonly kinds?: readonly ('dir' | 'file')[] | undefined;
  readonly limit?: number | undefined;
}

/** 建目录建议要的东西。 */
export interface DirectorySuggestionsOptions {
  readonly fileSystem: FileSystem;
  readonly rules: PathRules;
  readonly home: string;
  readonly timers: HostTimers;
  /** 不往里找的目录（macOS 的 `~/Library`、内部引擎的数据目录）；直接输入它里面的路径时只列一层。 */
  readonly excludedPaths: readonly string[];
}

type SuggestionKind = FsSuggestion['kind'];

interface ChildEntry {
  readonly name: string;
  readonly resolvedPath: string;
  readonly kind: SuggestionKind;
  readonly isViaSymlink: boolean;
}

interface TraversedEntry extends ChildEntry {
  readonly visiblePath: string;
  readonly depth: number;
}

interface RankedEntry extends RankFields {
  readonly path: string;
  readonly kind: SuggestionKind;
  readonly depth: number;
}

interface RawChild {
  readonly name: string;
  readonly kind: SuggestionKind | 'symlink';
}

interface ListingCacheEntry {
  readonly expiresAt: number;
  readonly modifiedMs: number;
  readonly changedMs: number;
  readonly children: readonly RawChild[];
}

interface SearchInput {
  readonly root: string;
  /** 在主目录下找：显示的路径写成 `~/…`。 */
  readonly isUnderHome: boolean;
  readonly plan: QueryPlan;
  readonly shouldIncludeDirectories: boolean;
  readonly shouldIncludeFiles: boolean;
  readonly limit: number;
  readonly excludedPaths: ReadonlySet<string>;
  readonly signal: AbortSignal;
}

const MAX_DEPTH = 12;
const MAX_ENTRIES_SCANNED = 20_000;
const CONFIDENT_RESULT_SCAN_THRESHOLD = 5000;
const LISTING_CACHE_TTL_MS = 8000;
const LISTING_CACHE_MAX_ENTRIES = 4000;
// 每个挂着的读盘都占着 libuv 线程池（默认 4 个）里的一个线程，挂住的读永远不返回；
// 用户打字时查询会堆起来，所以所有查询共用两个线程，剩下的留给别的
const FILESYSTEM_CONCURRENCY = 2;
const HIDDEN_PREFIX = '.';
const IGNORED_DIRECTORY_NAMES = new Set([
  'node_modules',
  'venv',
  'env',
  'virtualenv',
  'dist',
  'build',
  'target',
  'out',
  'coverage',
  'vendor',
  '__pycache__',
  '.git',
]);
const HOME_LABEL_PREFIX = '~';
const OPENDIR_BUFFER_SIZE = 256;

function childKindOf(dirent: Dirent): RawChild['kind'] | undefined {
  if (dirent.isDirectory()) {
    return 'dir';
  }
  if (dirent.isFile()) {
    return 'file';
  }
  return dirent.isSymbolicLink() ? 'symlink' : undefined;
}

function compareKinds(left: SuggestionKind, right: SuggestionKind): number {
  if (left === right) {
    return 0;
  }
  return left === 'dir' ? -1 : 1;
}

function compareRank(left: RankedEntry, right: RankedEntry): number {
  return (
    left.matchTier - right.matchTier ||
    left.segmentIndex - right.segmentIndex ||
    left.matchOffset - right.matchOffset ||
    left.fuzzyScore - right.fuzzyScore ||
    left.depth - right.depth ||
    compareKinds(left.kind, right.kind) ||
    left.path.localeCompare(right.path)
  );
}

function rankQueryOf(plan: QueryPlan): string {
  return (plan.isPathQuery ? plan.normalizedQuery : plan.searchTerm).toLowerCase();
}

function normalizeLimit(limit: number | undefined): number {
  const candidate =
    limit !== undefined && Number.isFinite(limit) ? Math.trunc(limit) : FS_SUGGEST_DEFAULT;
  return Math.max(1, Math.min(FS_SUGGEST_MAX, candidate));
}

async function* roundRobin<Item>(
  branches: AsyncIterable<AsyncGenerator<Item>>,
): AsyncGenerator<Item> {
  let active: AsyncIterable<AsyncGenerator<Item>> | AsyncGenerator<Item>[] = branches;
  for (;;) {
    const nextRound: AsyncGenerator<Item>[] = [];
    for await (const branch of active) {
      const next = await branch.next();
      if (next.done !== true) {
        nextRound.push(branch);
        yield next.value;
      }
    }
    if (nextRound.length === 0) {
      return;
    }
    active = nextRound;
  }
}

/**
 * 搜索框里打字时的目录建议：在这台 host 的主目录下按名字模糊匹配，或者按输入的路径补全。
 * 显示的路径（`label`）主目录下的写成 `~/…`，别处的是绝对路径；`hits` 是 `label` 里命中的字。
 */
export class DirectorySuggestions {
  private readonly options: DirectorySuggestionsOptions;
  private readonly stats: SharedCalls<Stats>;
  private readonly realpaths: SharedCalls<string>;
  private readonly listings: SharedCalls<RawChild[]>;
  private readonly listingCache = new Map<string, ListingCacheEntry>();

  // 几次查询走同一棵树时按同样的顺序、停在同一个挂住的目录上：共用那一次还没返回的调用，只占一个线程
  constructor(options: DirectorySuggestionsOptions) {
    this.options = options;
    const limiter = createCallLimiter(FILESYSTEM_CONCURRENCY);
    this.stats = new SharedCalls(limiter);
    this.realpaths = new SharedCalls(limiter);
    this.listings = new SharedCalls(limiter);
  }

  /** 给出建议，最匹配的在前。`signal` 取消时不再往下找，以取消的原因失败。 */
  async suggest(query: SuggestQuery, signal: AbortSignal): Promise<FsSuggestion[]> {
    const input = await this.searchInputOf(query, signal);
    if (input === undefined) {
      return [];
    }
    const exact = input.plan.isPathQuery ? await this.findExactEntry(input) : undefined;
    if (exact !== undefined && input.limit === 1) {
      return [this.suggestionOf(exact, input)];
    }
    const ranked = await this.searchCandidates(input);
    const best = this.dedupe(ranked).toSorted(compareRank);
    const ordered =
      exact === undefined ? best : [exact, ...best.filter((entry) => !this.isSame(entry, exact))];
    return ordered.slice(0, input.limit).map((entry) => this.suggestionOf(entry, input));
  }

  private async searchInputOf(
    query: SuggestQuery,
    signal: AbortSignal,
  ): Promise<SearchInput | undefined> {
    const { path } = this.options.rules;
    const kinds = query.kinds ?? ['dir'];
    const configuredRoot = searchRootOf(query.input, this.options.home, path);
    const root = await this.resolveDirectory(configuredRoot);
    if (root === undefined) {
      return undefined;
    }
    const plan = planQuery(query.input, { root, configuredRoot, path });
    if (plan === null || kinds.length === 0) {
      return undefined;
    }
    const excluded = await Promise.all(
      this.options.excludedPaths.map((excludedPath) => this.realpath(excludedPath)),
    );
    return {
      root,
      isUnderHome: configuredRoot === this.options.home,
      plan,
      shouldIncludeDirectories: kinds.includes('dir'),
      shouldIncludeFiles: kinds.includes('file'),
      limit: normalizeLimit(query.limit),
      excludedPaths: new Set(excluded.filter((excludedPath) => excludedPath !== undefined)),
      signal,
    };
  }

  private suggestionOf(entry: RankedEntry, input: SearchInput): FsSuggestion {
    const { path } = this.options.rules;
    const relative = relativeToRoot(input.root, entry.path, path);
    const homeLabel =
      relative === '.'
        ? HOME_LABEL_PREFIX
        : `${HOME_LABEL_PREFIX}${path.sep}${path.relative(input.root, entry.path)}`;
    const label = input.isUnderHome ? homeLabel : entry.path;
    // 打分用的是相对搜索的根的路径，显示的是 label：两者的尾巴一样长，命中的位置平移过去
    const shift = label.length - relative.length;
    const isPathQuery = input.plan.isPathQuery;
    const positions = matchPositions(rankQueryOf(input.plan), relative, { ...entry, isPathQuery });
    return {
      path: entry.path,
      label,
      kind: entry.kind,
      hits: positions.map((position) => position + shift),
    };
  }

  private dedupe(entries: readonly RankedEntry[]): RankedEntry[] {
    const unique = new Map<string, RankedEntry>();
    for (const entry of entries) {
      const key = `${entry.kind}:${entry.path}`;
      const existing = unique.get(key);
      if (existing === undefined || compareRank(entry, existing) < 0) {
        unique.set(key, entry);
      }
    }
    return [...unique.values()];
  }

  private isSame(left: RankedEntry, right: RankedEntry): boolean {
    return left.path === right.path && left.kind === right.kind;
  }

  private async searchCandidates(input: SearchInput): Promise<RankedEntry[]> {
    const { plan } = input;
    const isBrowsingRoot = plan.isPathQuery && plan.normalizedQuery === '';
    if (isBrowsingRoot || plan.isBrowsingExactPath) {
      return this.searchChildren(input);
    }
    if (!plan.isPathQuery || plan.parentPart === '') {
      return this.searchTree(input, { visiblePath: input.root, resolvedPath: input.root });
    }
    // 输入了上一级（`~/Developer/pas`）就从那里往下找；那一级不存在就拿整条路径跟整棵树比
    const typedParent = await this.resolveTypedParent(input);
    if (typedParent === undefined) {
      return this.searchTree(input, { visiblePath: input.root, resolvedPath: input.root });
    }
    if (this.isInsideExcludedPath(typedParent.resolvedPath, input)) {
      return this.searchChildren(input);
    }
    return this.searchTree(input, typedParent);
  }

  private async resolveTypedParent(
    input: SearchInput,
  ): Promise<{ readonly visiblePath: string; readonly resolvedPath: string } | undefined> {
    const { path } = this.options.rules;
    const visiblePath = path.resolve(input.root, input.plan.parentPart);
    const resolvedPath = await this.realpath(visiblePath);
    if (resolvedPath === undefined || !isPathInsideRoot(input.root, resolvedPath, path)) {
      return undefined;
    }
    const kind = await this.kindAt(resolvedPath);
    return kind === 'dir' ? { visiblePath, resolvedPath } : undefined;
  }

  private async findExactEntry(input: SearchInput): Promise<RankedEntry | undefined> {
    const { path } = this.options.rules;
    if (input.plan.normalizedQuery === '') {
      return undefined;
    }
    const visiblePath = path.resolve(input.root, input.plan.normalizedQuery);
    const resolvedPath = await this.realpath(visiblePath);
    if (resolvedPath === undefined || !isPathInsideRoot(input.root, resolvedPath, path)) {
      return undefined;
    }
    // 直接写出来的路径不按隐藏、排除过滤：用户点名要的就给
    const kind = await this.kindAt(resolvedPath);
    const isWanted =
      (kind === 'dir' && input.shouldIncludeDirectories) ||
      (kind === 'file' && input.shouldIncludeFiles);
    if (kind === undefined || !isWanted) {
      return undefined;
    }
    return {
      path: visiblePath,
      kind,
      ...rankPathMatch(rankQueryOf(input.plan), input.plan.normalizedQuery),
      depth: 0,
    };
  }

  private async searchChildren(input: SearchInput): Promise<RankedEntry[]> {
    const { path } = this.options.rules;
    const typedParent = path.resolve(
      input.root,
      input.plan.parentPart === '' ? '.' : input.plan.parentPart,
    );
    const parent = await this.realpath(typedParent);
    if (parent === undefined || !isPathInsideRoot(input.root, parent, path)) {
      return [];
    }
    // 在排除的目录里面是用户自己输入进来的，列出这一层
    const discoveryInput = this.isInsideExcludedPath(parent, input)
      ? { ...input, excludedPaths: new Set<string>() }
      : input;
    const ranked: RankedEntry[] = [];
    for await (const entry of this.readChildren(parent, input.signal)) {
      const isDiscoverable =
        isPathInsideRoot(input.root, entry.resolvedPath, path) &&
        this.shouldDiscover(entry, discoveryInput);
      if (!isDiscoverable) {
        continue;
      }
      const candidate = { ...entry, visiblePath: path.join(typedParent, entry.name), depth: 1 };
      if (this.shouldSuggest(candidate, input)) {
        ranked.push(this.rank(candidate, input));
      }
    }
    return ranked;
  }

  private async searchTree(
    input: SearchInput,
    start: { readonly visiblePath: string; readonly resolvedPath: string },
  ): Promise<RankedEntry[]> {
    const visited = new Set<string>([start.resolvedPath]);
    const branches = this.walkChildren({ parent: start, depth: 1, input, visited });
    const ranked: RankedEntry[] = [];
    const query =
      input.plan.normalizedQuery === '' ? input.plan.searchTerm : input.plan.normalizedQuery;
    let scanned = 0;
    let hasConfidentResult = false;
    for await (const entry of roundRobin(branches)) {
      input.signal.throwIfAborted();
      scanned += 1;
      if (this.shouldSuggest(entry, input)) {
        const rank = this.rank(entry, input);
        ranked.push(rank);
        hasConfidentResult ||= isConfidentRank(rank, query);
      }
      const isEnough = scanned >= CONFIDENT_RESULT_SCAN_THRESHOLD && hasConfidentResult;
      if (scanned >= MAX_ENTRIES_SCANNED || isEnough) {
        break;
      }
    }
    return ranked;
  }

  private async *walkBranch(
    entry: TraversedEntry,
    input: SearchInput,
    visited: Set<string>,
  ): AsyncGenerator<TraversedEntry> {
    yield entry;
    const isLeaf =
      entry.kind !== 'dir' || visited.has(entry.resolvedPath) || entry.depth >= MAX_DEPTH;
    if (isLeaf) {
      return;
    }
    visited.add(entry.resolvedPath);
    yield* roundRobin(this.walkChildren({ parent: entry, depth: entry.depth + 1, input, visited }));
  }

  // 轮到哪个分支才建它的迭代器：一次把每个兄弟的子树都建出来，扫描上限之外的几十万项会全留在内存里
  private async *walkChildren(walk: {
    readonly parent: { readonly visiblePath: string; readonly resolvedPath: string };
    readonly depth: number;
    readonly input: SearchInput;
    readonly visited: Set<string>;
  }): AsyncGenerator<AsyncGenerator<TraversedEntry>> {
    const { parent, depth, input, visited } = walk;
    const { path } = this.options.rules;
    for await (const child of this.readChildren(parent.resolvedPath, input.signal)) {
      const staysInsideRoot =
        !child.isViaSymlink || isPathInsideRoot(input.root, child.resolvedPath, path);
      if (!staysInsideRoot || !this.shouldDiscover(child, input)) {
        continue;
      }
      const visiblePath = path.join(parent.visiblePath, child.name);
      yield this.walkBranch({ ...child, visiblePath, depth }, input, visited);
    }
  }

  private shouldDiscover(entry: ChildEntry, input: SearchInput): boolean {
    if (this.isNewlyExcluded(entry, input)) {
      return false;
    }
    const isHidden = entry.name.startsWith(HIDDEN_PREFIX);
    if (entry.kind === 'file') {
      return input.shouldIncludeFiles && !isHidden;
    }
    return !IGNORED_DIRECTORY_NAMES.has(entry.name) && !isHidden;
  }

  // 一路走下来的上级都已经查过，只有这一项自己可能是排除的；链接能跳到别处，要整条查
  private isNewlyExcluded(entry: ChildEntry, input: SearchInput): boolean {
    if (input.excludedPaths.size === 0) {
      return false;
    }
    if (entry.isViaSymlink) {
      return this.isInsideExcludedPath(entry.resolvedPath, input);
    }
    return input.excludedPaths.has(entry.resolvedPath);
  }

  private isInsideExcludedPath(target: string, input: SearchInput): boolean {
    const { path } = this.options.rules;
    return [...input.excludedPaths].some((excluded) => isPathInsideRoot(excluded, target, path));
  }

  private shouldSuggest(entry: TraversedEntry, input: SearchInput): boolean {
    if (entry.name.startsWith(HIDDEN_PREFIX)) {
      return false;
    }
    const isWantedKind =
      entry.kind === 'dir' ? input.shouldIncludeDirectories : input.shouldIncludeFiles;
    if (!isWantedKind) {
      return false;
    }
    if (input.plan.normalizedQuery === '') {
      return true;
    }
    return this.rank(entry, input).matchTier !== NO_MATCH_TIER;
  }

  private rank(entry: TraversedEntry, input: SearchInput): RankedEntry {
    const relative = relativeToRoot(input.root, entry.visiblePath, this.options.rules.path);
    const query = rankQueryOf(input.plan);
    const fields = input.plan.isPathQuery
      ? rankPathMatch(query, relative)
      : rankTextMatch(query, relative);
    const depth = relative === '.' ? 0 : relative.split('/').length;
    return { path: entry.visiblePath, kind: entry.kind, ...fields, depth };
  }

  private async *readChildren(directory: string, signal: AbortSignal): AsyncGenerator<ChildEntry> {
    signal.throwIfAborted();
    for (const raw of await this.listChildren(directory)) {
      signal.throwIfAborted();
      const entry = await this.resolveChild(directory, raw);
      if (entry !== undefined) {
        yield entry;
      }
    }
  }

  // 同一个目录 8 秒内、修改时间没变就不再读盘（照内部引擎）
  private async listChildren(directory: string): Promise<readonly RawChild[]> {
    const info = await this.statOf(directory);
    if (info?.isDirectory() !== true) {
      return [];
    }
    const now = this.options.timers.now();
    const cached = this.listingCache.get(directory);
    const isFresh =
      cached !== undefined &&
      cached.expiresAt > now &&
      cached.modifiedMs === info.mtimeMs &&
      cached.changedMs === info.ctimeMs;
    if (isFresh) {
      return cached.children;
    }
    const children = await this.listings.run(directory, () => this.readRawChildren(directory));
    this.listingCache.set(directory, {
      expiresAt: now + LISTING_CACHE_TTL_MS,
      modifiedMs: info.mtimeMs,
      changedMs: info.ctimeMs,
      children,
    });
    this.pruneListingCache();
    return children;
  }

  private async readRawChildren(directory: string): Promise<RawChild[]> {
    const children: RawChild[] = [];
    try {
      const handle = await this.options.fileSystem.opendir(directory, {
        bufferSize: OPENDIR_BUFFER_SIZE,
      });
      for await (const dirent of handle) {
        const kind = childKindOf(dirent);
        if (kind !== undefined) {
          children.push({ name: dirent.name, kind });
        }
      }
    } catch {
      // 读不了、读到一半出错（没权限、目录被删了）：照内部引擎，当成没有、或者用已经读到的
    }
    return children.toSorted((left, right) => left.name.localeCompare(right.name));
  }

  private async resolveChild(directory: string, raw: RawChild): Promise<ChildEntry | undefined> {
    const visiblePath = this.options.rules.path.join(directory, raw.name);
    if (raw.kind !== 'symlink') {
      return { name: raw.name, resolvedPath: visiblePath, kind: raw.kind, isViaSymlink: false };
    }
    const resolvedPath = await this.realpath(visiblePath);
    if (resolvedPath === undefined) {
      return undefined;
    }
    const kind = await this.kindAt(resolvedPath);
    return kind === undefined
      ? undefined
      : { name: raw.name, resolvedPath, kind, isViaSymlink: true };
  }

  private statOf(target: string): Promise<Stats | undefined> {
    return this.stats
      .run(target, () => this.options.fileSystem.stat(target))
      .catch(() => undefined);
  }

  private async kindAt(target: string): Promise<SuggestionKind | undefined> {
    const info = await this.statOf(target);
    if (info?.isDirectory() === true) {
      return 'dir';
    }
    return info?.isFile() === true ? 'file' : undefined;
  }

  private realpath(target: string): Promise<string | undefined> {
    return this.realpaths
      .run(target, () => this.options.fileSystem.realpath(target))
      .catch(() => undefined);
  }

  private async resolveDirectory(target: string): Promise<string | undefined> {
    const resolved = await this.realpath(this.options.rules.path.resolve(target));
    if (resolved === undefined) {
      return undefined;
    }
    return (await this.kindAt(resolved)) === 'dir' ? resolved : undefined;
  }

  // 过期的条目读的时候就会被丢掉，这里只管总数不超（照内部引擎）
  private pruneListingCache(): void {
    for (const key of this.listingCache.keys()) {
      if (this.listingCache.size <= LISTING_CACHE_MAX_ENTRIES) {
        return;
      }
      this.listingCache.delete(key);
    }
  }
}
