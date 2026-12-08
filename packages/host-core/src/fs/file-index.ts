// 一个文件夹的常驻文件清单（需求 0076）：第一次要用时把文件夹列一遍（照 .gitignore，不进版本库目录，不跟着链接进目录），
// 之后靠监听推来的变化改；查询只在内存里筛、只留前 N 名。新查询以上一次查询开头时只在上一次的命中里筛（照 VS Code 的 rawSearchService）
import type { Stats } from 'node:fs';
import { FS_HIDDEN_NAMES, type FsKind, type FsSegment } from '@openatelier/protocol';
import ignore from 'ignore';
import type { HostTimers } from '../timers.ts';
import { mapConcurrently, yieldToEventLoop } from './concurrency.ts';
import { deadlineOf, waitUnlessAborted } from './deadline.ts';
import { READ_TIMEOUT_MS } from './directory-cache.ts';
import type { FileSystem } from './directory-snapshot.ts';
import type { PathRules } from './host-paths.ts';
import {
  nameHitsOf,
  piecesOf,
  scoreTarget,
  type MatchQuery,
  type MatchTarget,
} from './name-match.ts';
import { TopMatches } from './top-matches.ts';

/** 建一份文件清单要的东西。 */
export interface FileIndexOptions {
  readonly root: string;
  readonly fileSystem: FileSystem;
  readonly rules: PathRules;
  readonly timers: HostTimers;
  /** 不进清单的路径：host 自己的数据目录，macOS 受隐私保护的目录。 */
  readonly excludedPaths: ReadonlySet<string>;
}

/** 一次查询：查询的字、要文件还是文件夹、连不连续、最多几条。 */
export interface IndexQuery {
  readonly query: string;
  readonly kinds: ReadonlySet<FsKind>;
  readonly isContiguous: boolean;
  readonly limit: number;
}

/** 查到的一项：路径、种类、从文件夹往下的各级、名字里命中的字。 */
export interface FoundItem {
  readonly path: string;
  readonly kind: FsKind;
  readonly segments: FsSegment[];
  readonly hits: number[];
}

/** 一次查询的结果：前 N 名，和是不是还有更多。 */
export interface FoundItems {
  readonly items: FoundItem[];
  readonly isTruncated: boolean;
}

// 10 万项都在内存里：每项只记相对路径（和它的小写）、名字从哪开始、种类；绝对路径、各级只给查到的那几项现算
interface IndexedEntry extends MatchTarget {
  readonly kind: FsKind;
}

interface ListedName {
  readonly name: string;
  readonly isDirectory: boolean;
}

interface Narrowing {
  readonly version: number;
  readonly key: string;
  readonly query: string;
  readonly matched: readonly IndexedEntry[];
}

// 清单最多这么多项：再大的文件夹（比如整个主目录）后面的不进清单，内存有数
const MAX_INDEX_ENTRIES = 300_000;
// 同时读几个目录：读盘的线程池只有 4 个线程，别的请求也要用
const WALK_CONCURRENCY = 4;
const OPENDIR_BUFFER_SIZE = 4096;
// 每加这么多项让出一次事件循环，建清单时别的连接照常有回应
const YIELD_EVERY_ENTRIES = 4096;
const GITIGNORE = '.gitignore';
const UTF8 = 'utf8';
// 清单里的相对路径一律用 / 分开：.gitignore 的规则也是这样写的
const RELATIVE_SEPARATOR = '/';
const HIDDEN_NAMES: ReadonlySet<string> = new Set(FS_HIDDEN_NAMES);

function nameOf(relative: string): string {
  return relative.slice(relative.lastIndexOf(RELATIVE_SEPARATOR) + 1);
}

function parentOf(relative: string): string {
  const cut = relative.lastIndexOf(RELATIVE_SEPARATOR);
  return cut < 0 ? '' : relative.slice(0, cut);
}

// 用 join 拼出一整块的字符串：用 + 拼的是串起来的两截，比的时候还要再摊平一份，10 万项时多占几十 MB
function joinRelative(parent: string, name: string): string {
  return parent === '' ? name : [parent, name].join(RELATIVE_SEPARATOR);
}

async function readNames(path: string, fileSystem: FileSystem): Promise<ListedName[]> {
  const dir = await fileSystem.opendir(path, { bufferSize: OPENDIR_BUFFER_SIZE });
  const names: ListedName[] = [];
  // 链接只算一项、不进去：指向目录的链接 isDirectory() 是假
  for await (const dirent of dir) {
    names.push({ name: dirent.name.normalize('NFC'), isDirectory: dirent.isDirectory() });
  }
  return names;
}

/** 一个文件夹的文件清单。先 {@link FileIndex.rebuild}，用完 {@link FileIndex.dispose}。 */
export class FileIndex {
  readonly root: string;
  /** 清单满了，后面的没进来。 */
  isTruncated = false;
  private readonly options: FileIndexOptions;
  private entries = new Map<string, IndexedEntry>();
  private ignoreRules = new Map<string, ignore.Ignore>();
  private version = 0;
  private narrowing: Narrowing | null = null;
  private building: Promise<void> = Promise.resolve();
  private readonly controller = new AbortController();

  constructor(options: FileIndexOptions) {
    this.root = options.root;
    this.options = options;
  }

  /**
   * 从头列一遍；建好（或者建失败）时兑现。建的时候来的查询等它建好。
   * 上一遍还没列完时等它列完再从头来：两遍并着往同一份清单里加，先开始的那遍会把它读到的旧样子写回去。
   */
  rebuild(): Promise<void> {
    // 这里只用来排先后：上一遍失败了由等它的人（建清单的调用方、查询）去处理，新的一遍照样从头列
    const previous = this.building.catch(() => undefined);
    this.building = previous.then(() => {
      this.entries = new Map();
      this.ignoreRules = new Map();
      this.isTruncated = false;
      this.version += 1;
      return this.walk('');
    });
    return this.building;
  }

  /** 等清单建好；`signal` 取消时不再等。 */
  whenReady(signal: AbortSignal): Promise<void> {
    return waitUnlessAborted(this.building, signal);
  }

  /** 盘上这些路径（相对文件夹，用 / 分开）变了：逐个去看现在的样子，改清单；改了 .gitignore 就整个重建。 */
  async applyChanges(relatives: readonly string[]): Promise<void> {
    await this.building;
    if (relatives.some((relative) => nameOf(relative) === GITIGNORE)) {
      await this.rebuild();
      return;
    }
    for (const relative of new Set(relatives)) {
      await this.applyChange(relative);
    }
    this.version += 1;
  }

  /** 查：每一段都要对上，只留前 `limit` 名；命中的字只给留下的算。 */
  search(request: IndexQuery): FoundItems {
    const query: MatchQuery = {
      pieces: piecesOf(request.query),
      isContiguous: request.isContiguous,
    };
    const normalized = query.pieces.join(' ');
    const key = `${String(request.isContiguous)}:${[...request.kinds].toSorted().join(',')}`;
    const top = new TopMatches<IndexedEntry>(request.limit);
    const matched: IndexedEntry[] = [];
    for (const entry of this.candidatesFor({ key, query: normalized })) {
      const score = request.kinds.has(entry.kind) ? scoreTarget(entry, query) : null;
      if (score !== null) {
        matched.push(entry);
        top.add({ item: entry, score, relative: entry.relative });
      }
    }
    this.narrowing = { version: this.version, key, query: normalized, matched };
    const items = top.sorted().map(({ item }) => this.foundItemOf(item, nameHitsOf(item, query)));
    return { items, isTruncated: top.count > request.limit };
  }

  /** 不再用：还在建的停下。 */
  dispose(): void {
    this.controller.abort(new Error('文件清单不用了'));
  }

  // 上一次的命中能不能接着用：同一版清单、同样的选项，这次的查询以上一次开头；多了 / 以后从名字改成对路径，要从头来
  private candidatesFor(next: {
    readonly key: string;
    readonly query: string;
  }): Iterable<IndexedEntry> {
    const previous = this.narrowing;
    const canNarrow =
      previous !== null &&
      previous.version === this.version &&
      previous.key === next.key &&
      next.query.startsWith(previous.query) &&
      (previous.query.includes(RELATIVE_SEPARATOR) || !next.query.includes(RELATIVE_SEPARATOR));
    return canNarrow ? previous.matched : this.entries.values();
  }

  private foundItemOf(entry: IndexedEntry, hits: readonly number[]): FoundItem {
    const { path } = this.options.rules;
    const parts = entry.relative.split(RELATIVE_SEPARATOR);
    const segments = parts.map((label, index) => ({
      label,
      path: path.join(this.root, ...parts.slice(0, index + 1)),
    }));
    return { path: this.absoluteOf(entry.relative), kind: entry.kind, segments, hits: [...hits] };
  }

  private absoluteOf(relative: string): string {
    return relative === ''
      ? this.root
      : this.options.rules.path.join(this.root, ...relative.split(RELATIVE_SEPARATOR));
  }

  // 一层一层往下列，每层几个目录一起读
  private async walk(start: string): Promise<void> {
    const { signal } = this.controller;
    let level = [start];
    while (level.length > 0 && !this.isTruncated) {
      const nested = await mapConcurrently(
        level,
        { concurrency: WALK_CONCURRENCY, signal },
        (folder) => this.readFolder(folder),
      );
      level = nested.flat();
    }
  }

  // 读一个目录，把能进清单的加进来，返回要往下读的子目录
  private async readFolder(folder: string): Promise<string[]> {
    const names = await this.listNames(folder);
    if (names.some((listed) => listed.name === GITIGNORE)) {
      await this.loadIgnoreRules(folder);
    }
    const folders: string[] = [];
    for (const listed of names) {
      const relative = joinRelative(folder, listed.name);
      if (this.isTruncated || !this.isIndexable(relative, listed.isDirectory)) {
        continue;
      }
      await this.add(relative, listed.isDirectory);
      if (listed.isDirectory) {
        folders.push(relative);
      }
    }
    return folders;
  }

  private async listNames(folder: string): Promise<ListedName[]> {
    const { signal } = this.controller;
    const deadline = deadlineOf(signal, READ_TIMEOUT_MS, this.options.timers);
    try {
      return await waitUnlessAborted(
        readNames(this.absoluteOf(folder), this.options.fileSystem),
        deadline.signal,
      );
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      // 读不了的目录（没权限、受隐私保护读着挂住、读的时候被删了）不进清单，别的照常
      return [];
    } finally {
      deadline.dispose();
    }
  }

  private async loadIgnoreRules(folder: string): Promise<void> {
    const file = this.absoluteOf(joinRelative(folder, GITIGNORE));
    try {
      const text = await this.options.fileSystem.readFile(file, UTF8);
      this.ignoreRules.set(folder, ignore().add(text));
    } catch {
      // 读不了的 .gitignore 当它没有：清单里多几项总比整个建不起来好
      this.ignoreRules.delete(folder);
    }
  }

  // 从文件夹往下，每一层的 .gitignore 管它下面的路径；深的规则能把浅的改回来（`!` 开头的）
  private isIgnored(relative: string, isDirectory: boolean): boolean {
    const parts = relative.split(RELATIVE_SEPARATOR);
    let isIgnored = false;
    for (let depth = 0; depth < parts.length; depth += 1) {
      const rules = this.ignoreRules.get(parts.slice(0, depth).join(RELATIVE_SEPARATOR));
      const below = parts.slice(depth).join(RELATIVE_SEPARATOR);
      const result = rules?.test(isDirectory ? below + RELATIVE_SEPARATOR : below);
      if (result?.ignored === true) {
        isIgnored = true;
      } else if (result?.unignored === true) {
        isIgnored = false;
      }
    }
    return isIgnored;
  }

  private isIndexable(relative: string, isDirectory: boolean): boolean {
    const isHidden = HIDDEN_NAMES.has(nameOf(relative));
    const isExcluded = this.options.excludedPaths.has(this.absoluteOf(relative));
    return !isHidden && !isExcluded && !this.isIgnored(relative, isDirectory);
  }

  private async add(relative: string, isDirectory: boolean): Promise<void> {
    if (this.entries.size >= MAX_INDEX_ENTRIES) {
      this.isTruncated = true;
      return;
    }
    this.entries.set(relative, {
      relative,
      // 本来就是小写的路径 toLowerCase 回的是同一个字符串，不多占
      lowerRelative: relative.toLowerCase(),
      nameStart: relative.lastIndexOf(RELATIVE_SEPARATOR) + 1,
      kind: isDirectory ? 'dir' : 'file',
    });
    if (this.entries.size % YIELD_EVERY_ENTRIES === 0) {
      await yieldToEventLoop();
    }
  }

  private removeTree(relative: string): void {
    const prefix = relative + RELATIVE_SEPARATOR;
    for (const key of this.entries.keys()) {
      if (key === relative || key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  private async statOrNull(relative: string): Promise<Stats | null> {
    try {
      return await this.options.fileSystem.lstat(this.absoluteOf(relative));
    } catch {
      // 看不到就是它不在了（删了、改名走了），从清单里拿掉
      return null;
    }
  }

  private async applyChange(relative: string): Promise<void> {
    const parent = parentOf(relative);
    // 上级不在清单里（被忽略、被排除）的，它也不进
    const isParentIndexed = parent === '' || this.entries.has(parent);
    const info = await this.statOrNull(relative);
    const isDirectory = info?.isDirectory() === true;
    if (info === null || !isParentIndexed || !this.isIndexable(relative, isDirectory)) {
      this.removeTree(relative);
      return;
    }
    const isNew = !this.entries.has(relative);
    await this.add(relative, isDirectory);
    if (isNew && isDirectory) {
      await this.walk(relative);
    }
  }
}
