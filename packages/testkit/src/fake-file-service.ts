import {
  FS_FIND_DEFAULT,
  FS_HIDDEN_NAMES,
  FS_PAGE_DEFAULT,
  FS_SUGGEST_DEFAULT,
  fsContract,
  RemoteError,
  z,
  type CallOptions,
  type ErrorCode,
  type FsEntry,
  type FsFileContent,
  type FsFoundItem,
  type FsFilter,
  type FsSort,
  type FsSuggestion,
  type FsTag,
  type HostId,
  type Place,
  type ServiceContract,
  type ServiceProxy,
} from '@openatelier/sdk';

// 选择器模型的测试在核心程序里（没有 DOM、没有 Node 的类型），也导入这个假服务，所以计时器在这里自己声明；
// 浏览器和 Node 里都有这两个全局函数
declare function setTimeout(callback: () => void, delayMs: number): unknown;
declare function clearTimeout(timer: unknown): void;

// 假文件服务只认 Mac、Linux 的路径写法：选择器从不自己拆路径，用它测不到分隔符，Windows 的写法由 host 的单测管
const SEPARATOR = '/';
const ROOT = '/';
const HOME_MARK = '~';
const HIDDEN_PREFIX = '.';
const INVALID_NAMES: ReadonlySet<string> = new Set(['.', '..']);
// 跟 host 一样：名字里不能有 / \\ :
const FORBIDDEN_NAME_CHARACTERS = /[/\\:]/u;
const EXTENSION_MARK = '.';
const SPARE_START = 2;
// 主目录下有这些文件夹时出现在个人收藏里，照 host 的常用位置
const FAVORITE_FOLDERS: readonly { readonly name: string; readonly kind: Place['kind'] }[] = [
  { name: 'Desktop', kind: 'desktop' },
  { name: 'Documents', kind: 'documents' },
  { name: 'Downloads', kind: 'downloads' },
];
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * 假文件服务打开图标（`hasIcons`）时按种类给的图：各是一个像素的 PNG（base64），颜色不同，测试拿它认出画的是哪一种。
 * 文件夹、文件、`.app` 这类包、符号链接各一种（真的 host 上链接的图标带系统的小箭头，跟它指的东西不一样）。
 */
export const FAKE_ICONS = {
  folder:
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMIWPDsPwAF8ALWyWWG/QAAAABJRU5ErkJggg==',
  document:
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN4/fr1fwAJRwPB7c7o1AAAAABJRU5ErkJggg==',
  app: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOoOFHxHwAGLAK4ZzA9RwAAAABJRU5ErkJggg==',
  link: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGM4sSDgPwAGpAK4JbRKwAAAAABJRU5ErkJggg==',
} as const;

const FAKE_ICON_OF_KIND: Readonly<Record<FsEntry['kind'], string>> = {
  dir: FAKE_ICONS.folder,
  file: FAKE_ICONS.document,
  package: FAKE_ICONS.app,
  symlink: FAKE_ICONS.link,
  other: FAKE_ICONS.document,
};
// 造出来的大目录里，第 n 个文件在这个时刻之后 n 秒修改
const GENERATED_MTIME_BASE = Date.parse('2026-01-01T00:00:00Z');
const MS_PER_SECOND = 1000;

/**
 * 假文件服务里的一项：`'dir'`、`'file'`，或者写明种类和细节。`listError` 是列这个目录时回的错误，比如受系统隐私保护、
 * 读不到的目录回 `TIMEOUT`；没权限的写 `isReadable: false`（目录列它回 `PERMISSION_DENIED`）。
 * 文件的内容（需求 0072）：`text` 是 `read` 回的文字，不给时是空文件；`isBinary` 时 `read` 回它不是文本。
 */
export type FakeEntrySpec =
  | 'dir'
  | 'file'
  | {
      readonly kind: FsEntry['kind'];
      readonly size?: number;
      readonly mtime?: string;
      readonly isReadable?: boolean;
      readonly linkTarget?: 'dir' | 'file' | 'missing' | 'loop';
      readonly listError?: ErrorCode;
      readonly text?: string;
      readonly isBinary?: boolean;
    };

/** 假文件服务里访达侧栏的一个标签：名字、颜色，和带它的那些路径（路径要在 `entries` 里，不在的不列）。 */
export interface FakeTag extends FsTag {
  readonly paths: readonly string[];
}

/** {@link createFakeFileService} 的参数。 */
export interface FakeFileServiceOptions {
  /** 只答这台 host 的调用，别的 hostId 回 `UNAVAILABLE`。 */
  readonly hostId: HostId;
  /** 主目录：`places` 里的个人目录，`~` 换成它。它和它的上级自动建出来。 */
  readonly home: string;
  /** 绝对路径到这一项；上级目录自动建出来。 */
  readonly entries?: Readonly<Record<string, FakeEntrySpec>>;
  /** 访达侧栏的个人收藏；不给时是主目录和它下面存在的桌面、文稿、下载（跟 host 读不到访达侧栏时一样）。 */
  readonly favorites?: readonly Place[];
  /** 访达侧栏的标签，`places` 照这个顺序回，`tagged` 回带它的那些项。 */
  readonly tags?: readonly FakeTag[];
  /** 每次调用等多少毫秒再回；不给时是 0，也要等到下一轮才回，跟真的网络一样不会同步回来。 */
  readonly delayMs?: number;
  /** 给不给图标：不给时（默认）`icons` 跟不是 Mac 的 host 一样回 `UNAVAILABLE`；给时按种类回 {@link FAKE_ICONS} 里的图。 */
  readonly hasIcons?: boolean;
}

/** 假文件服务收到的一次调用：方法、入参（不带 hostId），以及结局。 */
export interface FakeFsCall {
  readonly method: string;
  readonly input: unknown;
  readonly outcome: 'pending' | 'done' | 'failed' | 'canceled';
}

/** 假文件服务：给 `ctx.fs` 用的代理，加上改延迟、看收到了哪些调用。 */
export interface FakeFileService {
  readonly proxy: ServiceProxy<typeof fsContract>;
  /** 收到过的调用，按先后。 */
  readonly calls: readonly FakeFsCall[];
  /** 移进废纸篓的路径，按先后。 */
  readonly trashed: readonly string[];
  /** 要在文件管理器里显示的路径，按先后。 */
  readonly revealed: readonly string[];
  /** 改之后每次调用的延迟。 */
  setDelay(delayMs: number): void;
  /** 之后调 `method` 都回 `code` 这个错误；`null` 恢复正常。 */
  failWith(method: MethodName, code: ErrorCode | null): void;
}

interface RecordedCall {
  readonly method: string;
  readonly input: unknown;
  outcome: FakeFsCall['outcome'];
}

interface FakeNode {
  readonly entry: FsEntry;
  readonly listError: ErrorCode | undefined;
  readonly text: string;
  readonly isBinary: boolean;
}

type MethodName = keyof (typeof fsContract)['methods'];

function joinPath(parent: string, name: string): string {
  return parent === ROOT ? ROOT + name : parent + SEPARATOR + name;
}

function parentOf(path: string): string | null {
  if (path === ROOT) {
    return null;
  }
  const cut = path.lastIndexOf(SEPARATOR);
  return cut === 0 ? ROOT : path.slice(0, cut);
}

function nameOf(path: string): string {
  return path === ROOT ? ROOT : path.slice(path.lastIndexOf(SEPARATOR) + 1);
}

function remoteError(code: ErrorCode, message: string): RemoteError {
  return new RemoteError({ code, message });
}

function nodeOf(path: string, spec: FakeEntrySpec): FakeNode {
  const detail = typeof spec === 'string' ? { kind: spec } : spec;
  const name = nameOf(path);
  const entry: FsEntry = {
    name,
    path,
    kind: detail.kind,
    hidden: name.startsWith(HIDDEN_PREFIX),
    readable: detail.isReadable ?? true,
    ...(detail.size === undefined ? {} : { size: detail.size }),
    ...(detail.mtime === undefined ? {} : { mtime: detail.mtime }),
    ...(detail.linkTarget === undefined ? {} : { linkTarget: { kind: detail.linkTarget } }),
  };
  return {
    entry,
    listError: detail.listError,
    text: detail.text ?? '',
    isBinary: detail.isBinary ?? false,
  };
}

type PlacementInput = z.output<typeof fsContract.methods.move.input>;

/** `path` 是不是 `directory` 自己或者在它里面。 */
function isWithin(path: string, directory: string): boolean {
  return path === directory || path.startsWith(joinPath(directory, ''));
}

function assertName(name: string): void {
  const isInvalid =
    name.trim() === '' || INVALID_NAMES.has(name) || FORBIDDEN_NAME_CHARACTERS.test(name);
  if (isInvalid) {
    throw remoteError('INVALID_INPUT', `名字不能是「${name}」`);
  }
}

function isFolder(entry: FsEntry): boolean {
  return entry.kind === 'dir' || entry.linkTarget?.kind === 'dir';
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function byName(left: FsEntry, right: FsEntry): number {
  return NAME_COLLATOR.compare(left.name.normalize('NFC'), right.name.normalize('NFC'));
}

function compareBy(sort: FsSort): (left: FsEntry, right: FsEntry) => number {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const byNumber = (valueOf: (entry: FsEntry) => number | undefined) => {
    return (left: FsEntry, right: FsEntry) => {
      const leftValue = valueOf(left) ?? Number.NEGATIVE_INFINITY;
      const rightValue = valueOf(right) ?? Number.NEGATIVE_INFINITY;
      return (leftValue - rightValue) * sign || byName(left, right);
    };
  };
  const comparators: Readonly<Record<FsSort['by'], (left: FsEntry, right: FsEntry) => number>> = {
    name: (left, right) => byName(left, right) * sign,
    kind: (left, right) =>
      extensionOf(left.name).localeCompare(extensionOf(right.name)) * sign || byName(left, right),
    size: byNumber((entry) => entry.size),
    mtime: byNumber((entry) => (entry.mtime === undefined ? undefined : Date.parse(entry.mtime))),
  };
  const compare = comparators[sort.by];
  return (left, right) => Number(isFolder(right)) - Number(isFolder(left)) || compare(left, right);
}

function matchesFilter(entry: FsEntry, filter: FsFilter | undefined): boolean {
  if (filter === undefined) {
    return true;
  }
  const kind = isFolder(entry) ? 'dir' : 'file';
  const isKindOk = filter.kinds === undefined || filter.kinds.includes(kind);
  const extensions = filter.extensions?.map((each) => each.toLowerCase());
  const isExtensionOk = extensions === undefined || extensions.includes(extensionOf(entry.name));
  const query = filter.query?.toLowerCase() ?? '';
  return isKindOk && isExtensionOk && entry.name.toLowerCase().includes(query);
}

function hitsOf(start: number, length: number): number[] {
  return Array.from({ length }, (_, index) => start + index);
}

function parseInput<Schema extends z.ZodType>(schema: Schema, input: unknown): z.output<Schema> {
  const parsed = z.safeParse(schema, input);
  if (!parsed.success) {
    throw remoteError('INVALID_INPUT', `入参不对：${parsed.error.message}`);
  }
  return parsed.data;
}

/** 按给的目录树答文件服务的那几个方法；不管延迟和取消，那些在 {@link createFakeFileService} 里。 */
class FakeFileTree {
  private readonly nodes = new Map<string, FakeNode>();
  private readonly children = new Map<string, Set<string>>();
  private readonly home: string;
  private readonly favorites: readonly Place[] | undefined;
  private readonly tags: readonly FakeTag[];
  private readonly hasIcons: boolean;

  constructor(options: FakeFileServiceOptions) {
    this.home = options.home;
    this.favorites = options.favorites;
    this.tags = options.tags ?? [];
    this.hasIcons = options.hasIcons ?? false;
    this.add(ROOT, 'dir');
    this.add(options.home, 'dir');
    for (const [path, spec] of Object.entries(options.entries ?? {})) {
      this.add(path, spec);
    }
  }

  readonly methods: Readonly<Record<MethodName, (input: unknown) => unknown>> = {
    list: (input) => this.list(parseInput(fsContract.methods.list.input, input)),
    stat: (input) => this.requireNode(parseInput(fsContract.methods.stat.input, input).path).entry,
    places: () => this.places(),
    tagged: (input) => this.tagged(parseInput(fsContract.methods.tagged.input, input).tag),
    icons: (input) => this.icons(parseInput(fsContract.methods.icons.input, input).paths),
    read: (input) => this.read(parseInput(fsContract.methods.read.input, input).path),
    suggest: (input) => this.suggest(parseInput(fsContract.methods.suggest.input, input)),
    findFiles: (input) => this.findFiles(parseInput(fsContract.methods.findFiles.input, input)),
    mkdir: (input) => this.mkdir(parseInput(fsContract.methods.mkdir.input, input)),
    createFile: (input) => this.createFile(parseInput(fsContract.methods.createFile.input, input)),
    move: (input) => this.place(parseInput(fsContract.methods.move.input, input), 'move'),
    copy: (input) => this.place(parseInput(fsContract.methods.copy.input, input), 'copy'),
    trash: (input) => {
      this.moveToTrash(parseInput(fsContract.methods.trash.input, input).path);
      return {};
    },
    reveal: (input) => {
      const { path } = parseInput(fsContract.methods.reveal.input, input);
      this.requireNode(path);
      this.revealed.push(path);
      return {};
    },
  };

  /** 移进废纸篓的路径，按先后。 */
  readonly trashed: string[] = [];
  /** 要在文件管理器里显示的路径，按先后。 */
  readonly revealed: string[] = [];

  private add(path: string, spec: FakeEntrySpec): void {
    const parent = parentOf(path);
    if (parent !== null && !this.nodes.has(parent)) {
      this.add(parent, 'dir');
    }
    this.nodes.set(path, nodeOf(path, spec));
    if (parent !== null) {
      const siblings = this.children.get(parent) ?? new Set();
      siblings.add(path);
      this.children.set(parent, siblings);
    }
  }

  private requireNode(path: string): FakeNode {
    const node = this.nodes.get(path);
    if (node === undefined) {
      throw remoteError('NOT_FOUND', `${path} 不存在`);
    }
    return node;
  }

  private requireDirectory(path: string): FakeNode {
    const node = this.requireNode(path);
    if (!isFolder(node.entry)) {
      throw remoteError('NOT_FOUND', `${path} 不是目录`);
    }
    if (node.listError !== undefined) {
      throw remoteError(node.listError, `${path} 读不到`);
    }
    if (!node.entry.readable) {
      throw remoteError('PERMISSION_DENIED', `没有权限读 ${path}`);
    }
    return node;
  }

  private entriesIn(path: string): FsEntry[] {
    const childPaths = [...(this.children.get(path) ?? [])];
    return childPaths.flatMap((childPath) => this.nodes.get(childPath)?.entry ?? []);
  }

  private list(input: z.output<typeof fsContract.methods.list.input>) {
    this.requireDirectory(input.path);
    const all = this.entriesIn(input.path);
    const shouldShowHidden = input.showHidden === true;
    const shown = all
      .filter((entry) => shouldShowHidden || !entry.hidden)
      .filter((entry) => matchesFilter(entry, input.filter))
      .toSorted(compareBy(input.sort ?? { by: 'name', dir: 'asc' }));
    const offset = input.cursor === undefined ? 0 : Number(input.cursor);
    const end = offset + (input.limit ?? FS_PAGE_DEFAULT);
    const hiddenCount = shouldShowHidden ? 0 : all.filter((entry) => entry.hidden).length;
    return {
      path: input.path,
      segments: this.segmentsOf(input.path),
      parent: parentOf(input.path),
      entries: shown.slice(offset, end),
      nextCursor: end < shown.length ? String(end) : null,
      total: shown.length,
      hiddenCount,
    };
  }

  private segmentsOf(path: string): { label: string; path: string }[] {
    const parent = parentOf(path);
    const own = { label: nameOf(path), path };
    return parent === null ? [own] : [...this.segmentsOf(parent), own];
  }

  private places() {
    const standard: Place[] = [{ label: nameOf(this.home), path: this.home, kind: 'home' }];
    for (const folder of FAVORITE_FOLDERS) {
      const path = joinPath(this.home, folder.name);
      if (this.nodes.has(path)) {
        standard.push({ label: folder.name, path, kind: folder.kind });
      }
    }
    const pathOf = (name: string) => {
      const path = joinPath(this.home, name);
      return this.nodes.has(path) ? path : null;
    };
    return {
      favorites: this.favorites ?? standard,
      locations: [{ label: ROOT, path: ROOT, kind: 'volume' }],
      tags: this.tags.map(({ name, color }) => ({ name, color })),
      known: {
        home: this.home,
        desktop: pathOf('Desktop'),
        documents: pathOf('Documents'),
        downloads: pathOf('Downloads'),
      },
    };
  }

  private tagged(name: string) {
    const paths = this.tags.find((tag) => tag.name === name)?.paths ?? [];
    const entries = paths
      .flatMap((path) => this.nodes.get(path)?.entry ?? [])
      .toSorted(compareBy({ by: 'name', dir: 'asc' }));
    return { entries, isTruncated: false };
  }

  private icons(paths: readonly string[]) {
    if (!this.hasIcons) {
      throw remoteError('UNAVAILABLE', '假文件服务没打开图标，跟不是 Mac 的 host 一样');
    }
    const drawn = paths.map((path) => {
      const node = this.nodes.get(path);
      return node === undefined ? null : FAKE_ICON_OF_KIND[node.entry.kind];
    });
    const images = [...new Set(drawn.filter((image) => image !== null))];
    return { images, icons: drawn.map((image) => (image === null ? null : images.indexOf(image))) };
  }

  /** 跟 host 一样：不是文件回 `NOT_FOUND`，读不了回 `PERMISSION_DENIED`；不给大小时按字数算。 */
  private read(path: string): FsFileContent {
    const node = this.requireNode(path);
    const isFile = node.entry.kind === 'file' || node.entry.linkTarget?.kind === 'file';
    if (!isFile) {
      throw remoteError('NOT_FOUND', `${path} 不是文件`);
    }
    if (!node.entry.readable) {
      throw remoteError('PERMISSION_DENIED', `没有权限读 ${path}`);
    }
    const size = node.entry.size ?? node.text.length;
    const mtime = node.entry.mtime ?? new Date(GENERATED_MTIME_BASE).toISOString();
    if (node.isBinary) {
      return { kind: 'binary', size, mtime };
    }
    return { kind: 'text', text: node.text, isTruncated: false, size, mtime };
  }

  /**
   * 跟 host 一样在文件夹下面按名字找、不进 `FS_HIDDEN_NAMES`；假服务只认名字里连续出现的字（不分大小写），按路径排，
   * 没有驼峰匹配和打分。
   */
  private findFiles(input: z.output<typeof fsContract.methods.findFiles.input>) {
    this.requireDirectory(input.root);
    const query = input.query.toLowerCase();
    const kinds = input.kinds ?? ['file', 'dir'];
    const found = [...this.nodes.keys()]
      .filter((path) => isWithin(path, input.root) && path !== input.root)
      .toSorted()
      .flatMap((path) => this.foundItemOf(path, { root: input.root, query, kinds }));
    const limit = input.limit ?? FS_FIND_DEFAULT;
    return { items: found.slice(0, limit), isTruncated: found.length > limit };
  }

  private foundItemOf(
    path: string,
    search: { readonly root: string; readonly query: string; readonly kinds: readonly string[] },
  ): FsFoundItem[] {
    const parts = path.slice(joinPath(search.root, '').length).split(SEPARATOR);
    if (parts.some((part) => FS_HIDDEN_NAMES.includes(part))) {
      return [];
    }
    const entry = this.requireNode(path).entry;
    const kind = isFolder(entry) ? 'dir' : 'file';
    const start = entry.name.toLowerCase().indexOf(search.query);
    if (start < 0 || !search.kinds.includes(kind)) {
      return [];
    }
    const segments = parts.map((label, index) => ({
      label,
      path: joinPath(search.root, parts.slice(0, index + 1).join(SEPARATOR)),
    }));
    return [{ path, kind, segments, hits: hitsOf(start, search.query.length) }];
  }

  private suggest(input: z.output<typeof fsContract.methods.suggest.input>) {
    const kinds = input.kinds ?? ['dir'];
    const isPath = input.input.startsWith(ROOT) || input.input.startsWith(HOME_MARK);
    const items = isPath ? this.completePath(input.input) : this.searchNames(input.input);
    const wanted = items.filter((item) => kinds.includes(item.kind));
    return { items: wanted.slice(0, input.limit ?? FS_SUGGEST_DEFAULT) };
  }

  private completePath(typed: string): FsSuggestion[] {
    const expanded = typed.startsWith(HOME_MARK)
      ? this.home + typed.slice(HOME_MARK.length)
      : typed;
    const cut = expanded.lastIndexOf(SEPARATOR);
    const parent = cut <= 0 ? ROOT : expanded.slice(0, cut);
    const fragment = expanded.slice(cut + 1).toLowerCase();
    return this.entriesIn(parent)
      .filter((entry) => !entry.hidden && entry.name.toLowerCase().startsWith(fragment))
      .toSorted(compareBy({ by: 'name', dir: 'asc' }))
      .map((entry) => this.suggestionOf(entry, hitsOf(0, fragment.length)));
  }

  private searchNames(typed: string): FsSuggestion[] {
    const query = typed.toLowerCase();
    return [...this.nodes.values()]
      .map((node) => node.entry)
      .filter((entry) => !entry.hidden && entry.path !== ROOT)
      .flatMap((entry) => {
        const start = entry.name.toLowerCase().indexOf(query);
        return start < 0 ? [] : [this.suggestionOf(entry, hitsOf(start, query.length))];
      })
      .toSorted((left, right) => left.path.localeCompare(right.path));
  }

  private suggestionOf(entry: FsEntry, hits: number[]): FsSuggestion {
    const kind = isFolder(entry) ? 'dir' : 'file';
    return { path: entry.path, label: entry.name, kind, hits };
  }

  private mkdir(input: z.output<typeof fsContract.methods.mkdir.input>): FsEntry {
    return this.create(input, 'dir');
  }

  // 带文字的照写进去，重名时 keepBoth 照 host 换成「名字 2」（需求 0160）
  private createFile(input: z.output<typeof fsContract.methods.createFile.input>): FsEntry {
    this.requireDirectory(input.parent);
    const isTaken = this.nodes.has(joinPath(input.parent, input.name));
    const name =
      isTaken && input.onConflict === 'keepBoth'
        ? this.spareName(input.parent, input.name, false)
        : input.name;
    const spec: FakeEntrySpec = { kind: 'file', text: input.text ?? '' };
    return this.create({ parent: input.parent, name }, spec);
  }

  private create(
    input: { readonly parent: string; readonly name: string },
    kind: FakeEntrySpec,
  ): FsEntry {
    this.requireDirectory(input.parent);
    assertName(input.name);
    const path = joinPath(input.parent, input.name);
    if (this.nodes.has(path)) {
      throw remoteError('CONFLICT', `${path} 已经有了`);
    }
    this.add(path, kind);
    return this.requireNode(path).entry;
  }

  /** 这一项和它里面的所有项的路径，自己在最前面。 */
  private subtreeOf(path: string): string[] {
    const inside = [...(this.children.get(path) ?? [])].flatMap((child) => this.subtreeOf(child));
    return [path, ...inside];
  }

  /** 盘的根目录、主目录和它的上级都不许挪走、删掉，跟 host 一样。 */
  private assertRemovable(path: string): void {
    if (path === ROOT || isWithin(this.home, path)) {
      throw remoteError('INVALID_INPUT', `不能挪走、删掉 ${path}`);
    }
  }

  /** 跟 host 一样，删东西只有移到废纸篓：重名替换时被盖掉的那一项也是（需求 0071）。 */
  private moveToTrash(path: string): void {
    this.assertRemovable(path);
    this.requireNode(path);
    this.detach(path);
    this.trashed.push(path);
  }

  private detach(path: string): void {
    for (const each of this.subtreeOf(path)) {
      this.nodes.delete(each);
      this.children.delete(each);
    }
    const parent = parentOf(path);
    if (parent !== null) {
      this.children.get(parent)?.delete(path);
    }
  }

  /** 把 `source` 这一项连里面的照样放一份到 `target`。 */
  private graft(source: string, target: string): void {
    const paths = this.subtreeOf(source);
    const copies = paths.map((path) => {
      const copied = target + path.slice(source.length);
      const node = this.requireNode(path);
      const name = nameOf(copied);
      const entry = { ...node.entry, name, path: copied, hidden: name.startsWith(HIDDEN_PREFIX) };
      return { path: copied, node: { ...node, entry } };
    });
    for (const copy of copies) {
      this.nodes.set(copy.path, copy.node);
      const parent = parentOf(copy.path);
      if (parent !== null) {
        this.children.set(parent, (this.children.get(parent) ?? new Set()).add(copy.path));
      }
    }
  }

  /** 目录里没人用的名字：`名字 2`、`名字 3`……，文件加在扩展名前面，跟 host 一样。 */
  private spareName(parent: string, name: string, isDirectory: boolean): string {
    const dot = isDirectory ? -1 : name.lastIndexOf(EXTENSION_MARK);
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : '';
    const numbers = Array.from({ length: this.nodes.size + 1 }, (_, index) => index + SPARE_START);
    const free = numbers.find(
      (number) => !this.nodes.has(joinPath(parent, `${stem} ${String(number)}${extension}`)),
    );
    return `${stem} ${String(free)}${extension}`;
  }

  /** 目标上有同名的一项时照 `onConflict` 定下最后放到哪。 */
  private settle(input: PlacementInput, target: string): string {
    const policy = input.onConflict ?? 'fail';
    if (policy === 'fail') {
      throw remoteError('CONFLICT', `${target} 已经有了`);
    }
    if (policy === 'keepBoth') {
      const isDirectory = isFolder(this.requireNode(input.source).entry);
      return joinPath(input.parent, this.spareName(input.parent, input.name, isDirectory));
    }
    if (target === input.source) {
      throw remoteError('INVALID_INPUT', `不能用 ${target} 替换它自己`);
    }
    this.moveToTrash(target);
    return target;
  }

  private place(input: PlacementInput, kind: 'move' | 'copy'): FsEntry {
    assertName(input.name);
    this.requireNode(input.source);
    this.requireDirectory(input.parent);
    const wanted = joinPath(input.parent, input.name);
    if (wanted !== input.source && isWithin(wanted, input.source)) {
      throw remoteError('INVALID_INPUT', `不能把 ${input.source} 放进它自己里面`);
    }
    const isSamePlace = wanted === input.source;
    if (kind === 'move' && isSamePlace) {
      return this.requireNode(wanted).entry;
    }
    if (kind === 'move') {
      this.assertRemovable(input.source);
    }
    const target = this.nodes.has(wanted) ? this.settle(input, wanted) : wanted;
    this.graft(input.source, target);
    if (kind === 'move') {
      this.detach(input.source);
    }
    return this.requireNode(target).entry;
  }
}

/** 按契约校验出参；不合声明说明假服务自己写错了，照真的代理当作 host 出错。 */
function parseOutput<
  Contract extends ServiceContract,
  Name extends keyof Contract['methods'] & string,
>(
  contract: Contract,
  method: Name,
  output: unknown,
): z.output<Contract['methods'][Name]['output']> {
  const methods: Contract['methods'] = contract.methods;
  const spec = methods[method];
  if (spec === undefined) {
    throw remoteError('INTERNAL', `${method} 不在契约里`);
  }
  // 显式给出类型参数：直接传 spec.output 时 TypeScript 按约束推成 unknown，出参的类型就丢了
  const parsed = z.safeParse<Contract['methods'][Name]['output']>(spec.output, output);
  if (!parsed.success) {
    throw remoteError('INTERNAL', `${method} 回的出参不合声明：${parsed.error.message}`);
  }
  return parsed.data;
}

function canceled(): RemoteError {
  return remoteError('CANCELED', '调用方不要结果了');
}

function waitFor(delayMs: number, options: CallOptions | undefined): Promise<void> {
  const { signal } = options ?? {};
  return new Promise((resolve, reject) => {
    if (signal?.isCancelled === true) {
      reject(canceled());
      return;
    }
    const stopListening = signal?.onCancel(() => {
      clearTimeout(timer);
      reject(canceled());
    });
    const timer = setTimeout(() => {
      stopListening?.();
      resolve();
    }, delayMs);
  });
}

/**
 * 建一个假文件服务：按给的目录树回 `list`（分页、排序、隐藏、过滤）、`stat`、`places`、`tagged`、`icons`（要打开）、`read`、`suggest`、`findFiles`，`mkdir`、`createFile`、
 * `move`、`copy`、`trash` 改的是它内存里的目录树（规则照 host），`reveal` 只记下来；入参出参都按文件契约校验；能设延迟，调用方的取消信号一到就回 `CANCELED`。`watchDir` 不推任何变化。给插件的模型测试和测试构建用。
 */
export function createFakeFileService(options: FakeFileServiceOptions): FakeFileService {
  const tree = new FakeFileTree(options);
  const calls: RecordedCall[] = [];
  const failures = new Map<MethodName, ErrorCode>();
  let delayMs = options.delayMs ?? 0;
  const proxy: ServiceProxy<typeof fsContract> = {
    async call(method, request, callOptions) {
      const { hostId, ...input } = request;
      const record: RecordedCall = { method, input, outcome: 'pending' };
      calls.push(record);
      try {
        await waitFor(delayMs, callOptions);
        if (hostId !== options.hostId) {
          throw remoteError('UNAVAILABLE', `还没有连上 host ${hostId}`);
        }
        const failure = failures.get(method);
        if (failure !== undefined) {
          throw remoteError(failure, `测试让 ${method} 回 ${failure}`);
        }
        const output = parseOutput(fsContract, method, tree.methods[method](input));
        record.outcome = 'done';
        return output;
      } catch (error) {
        const isCanceled = error instanceof RemoteError && error.code === 'CANCELED';
        record.outcome = isCanceled ? 'canceled' : 'failed';
        throw error;
      }
    },
    watch: () => ({ cursor: () => undefined, close: () => undefined }),
  };
  return {
    proxy,
    calls,
    trashed: tree.trashed,
    revealed: tree.revealed,
    setDelay: (next) => {
      delayMs = next;
    },
    failWith: (method, code) => {
      if (code === null) {
        failures.delete(method);
        return;
      }
      failures.set(method, code);
    },
  };
}

/**
 * 造一个有 `count` 个文件的目录（`file-1.txt`、`file-2.txt`……，大小、修改时间都有），交给 {@link createFakeFileService} 的
 * `entries`。测大目录的性能用。
 */
export function manyFiles(directory: string, count: number): Record<string, FakeEntrySpec> {
  const entries: Record<string, FakeEntrySpec> = {};
  for (let index = 1; index <= count; index += 1) {
    entries[joinPath(directory, `file-${String(index)}.txt`)] = {
      kind: 'file',
      size: index,
      mtime: new Date(GENERATED_MTIME_BASE + index * MS_PER_SECOND).toISOString(),
    };
  }
  return entries;
}
