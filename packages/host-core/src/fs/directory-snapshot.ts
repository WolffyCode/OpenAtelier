import type { CopyOptions, Dir, RmOptions, Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { mapConcurrently, yieldToEventLoop } from './concurrency.ts';
import { extensionOf, sortKeyOf, type SortableEntry } from './entry-order.ts';

/**
 * 文件服务用到的 Node 文件接口，只留用到的那几个签名；`node:fs/promises` 本身就满足它。
 * 测试换成一个会记下调用、能卡住的，验取消和超时。
 */
export interface FileSystem {
  opendir(path: string, options: { readonly bufferSize: number }): Promise<Dir>;
  stat(path: string): Promise<Stats>;
  lstat(path: string): Promise<Stats>;
  access(path: string, mode: number): Promise<void>;
  mkdir(path: string): Promise<unknown>;
  readdir(path: string): Promise<string[]>;
  realpath(path: string): Promise<string>;
  writeFile(path: string, data: string, options: { readonly flag: string }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  cp(from: string, to: string, options: CopyOptions): Promise<void>;
  rm(path: string, options: RmOptions): Promise<void>;
  open(path: string, flags: string): Promise<FileHandle>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}

/** 一项是什么：`package` 是 macOS 的应用包这类目录，当文件显示。 */
type EntryKind = 'dir' | 'file' | 'symlink' | 'package' | 'other';

/** 符号链接指向什么；悬空的是 `missing`，成环的是 `loop`。 */
type LinkTargetKind = 'dir' | 'file' | 'missing' | 'loop';

/** 读目录时就知道的：名字、种类、链接指向、是不是隐藏，以及排序要的键。 */
export interface SnapshotEntry extends SortableEntry {
  readonly kind: EntryKind;
  readonly linkTarget?: LinkTargetKind | undefined;
  readonly isHidden: boolean;
}

/** 读一个目录要的东西。 */
export interface DirectoryReadOptions {
  readonly fileSystem: FileSystem;
  readonly signal: AbortSignal;
  /** 认不认应用包：只有 macOS 认。 */
  readonly hasPackages: boolean;
  /** 不出现在结果里的路径（内部引擎的数据目录）。 */
  readonly excludedPaths: ReadonlySet<string>;
}

// 一次从系统取这么多项。每一批要进一次读盘线程，批小了来回多：1 万项时取 256 项一批要 20～35 毫秒，
// 4096 项一批 10～15 毫秒（需求 0031 实测）
const OPENDIR_BUFFER_SIZE = 4096;
// 每读这么多项让出一次事件循环、查一次取消：排序键在读的时候顺手算，这一段也一起分摊开
const YIELD_EVERY_ENTRIES = 2048;
// 链接要再取一次目标的信息，限并发：读盘的线程池只有 4 个线程，别人也要用
const LINK_CONCURRENCY = 16;
const PACKAGE_EXTENSIONS = new Set([
  'app',
  'bundle',
  'framework',
  'plugin',
  'kext',
  'xpc',
  'appex',
  'photoslibrary',
]);
const HIDDEN_PREFIX = '.';

interface RawEntry {
  readonly name: string;
  readonly kind: EntryKind;
}

/** 读出来的一层：不是链接的已经算好排序键，链接等看过目标再算。 */
interface ReadEntries {
  readonly entries: (SnapshotEntry | RawEntry)[];
  /** 链接在 `entries` 里的位置。 */
  readonly linkIndexes: number[];
}

/** 目录项和文件信息都能回答的三个问题。 */
interface TypedEntry {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && Reflect.get(error, 'code') === code;
}

/** 符号链接指向什么：跟着链接取目标的信息，取不到是悬空（`missing`），一圈绕回来是 `loop`。 */
async function linkTargetOf(path: string, fileSystem: FileSystem): Promise<LinkTargetKind> {
  try {
    const target = await fileSystem.stat(path);
    return target.isDirectory() ? 'dir' : 'file';
  } catch (error) {
    if (hasErrorCode(error, 'ELOOP')) {
      return 'loop';
    }
    // 悬空、目标读不了，都当成目标不在了
    return 'missing';
  }
}

function kindOf(typed: TypedEntry, name: string, hasPackages: boolean): EntryKind {
  if (typed.isDirectory()) {
    const isPackage = hasPackages && PACKAGE_EXTENSIONS.has(extensionOf(name));
    return isPackage ? 'package' : 'dir';
  }
  if (typed.isFile()) {
    return 'file';
  }
  if (typed.isSymbolicLink()) {
    return 'symlink';
  }
  return 'other';
}

// 排序键、扩展名、算不算文件夹在这里一次算好
function snapshotEntryOf(raw: RawEntry, linkTarget: LinkTargetKind | undefined): SnapshotEntry {
  const isFolder = raw.kind === 'dir' || linkTarget === 'dir';
  return {
    name: raw.name,
    kind: raw.kind,
    linkTarget,
    isHidden: raw.name.startsWith(HIDDEN_PREFIX),
    sortKey: sortKeyOf(raw.name),
    extension: extensionOf(raw.name),
    isFolder,
  };
}

// 这一层里不列的名字：每一项都拼一次路径去比，10 万项时光拼路径就要几十毫秒
function excludedNamesIn(directory: string, excludedPaths: ReadonlySet<string>): Set<string> {
  const names = new Set<string>();
  for (const excluded of excludedPaths) {
    if (dirname(excluded) === directory) {
      names.add(basename(excluded));
    }
  }
  return names;
}

// 流式读：一批一批从系统取，中途取消就停下；退出循环时目录句柄由迭代器关掉
async function readEntries(directory: string, options: DirectoryReadOptions): Promise<ReadEntries> {
  const { fileSystem, signal, hasPackages } = options;
  signal.throwIfAborted();
  const excludedNames = excludedNamesIn(directory, options.excludedPaths);
  const handle = await fileSystem.opendir(directory, { bufferSize: OPENDIR_BUFFER_SIZE });
  const entries: (SnapshotEntry | RawEntry)[] = [];
  const linkIndexes: number[] = [];
  let sinceYield = 0;
  for await (const dirent of handle) {
    sinceYield += 1;
    if (sinceYield >= YIELD_EVERY_ENTRIES) {
      sinceYield = 0;
      await yieldToEventLoop();
      signal.throwIfAborted();
    }
    if (excludedNames.has(dirent.name)) {
      continue;
    }
    const raw = { name: dirent.name, kind: kindOf(dirent, dirent.name, hasPackages) };
    if (raw.kind === 'symlink') {
      linkIndexes.push(entries.length);
      entries.push(raw);
    } else {
      entries.push(snapshotEntryOf(raw, undefined));
    }
  }
  return { entries, linkIndexes };
}

/**
 * 单独一个路径的那一项（`stat`、`mkdir` 用）：不跟着链接取信息，链接再看一次目标。
 * @throws 取不到这个路径的信息时（错误原样抛出）
 */
export async function entryAt(
  path: string,
  options: Pick<DirectoryReadOptions, 'fileSystem' | 'hasPackages'>,
): Promise<SnapshotEntry> {
  const name = basename(path);
  const info = await options.fileSystem.lstat(path);
  const raw = { name, kind: kindOf(info, name, options.hasPackages) };
  const linkTarget =
    raw.kind === 'symlink' ? await linkTargetOf(path, options.fileSystem) : undefined;
  return snapshotEntryOf(raw, linkTarget);
}

/**
 * 读出一个目录里的全部项：类型来自目录项本身，不对每一项取文件信息；只有符号链接再看一次目标。
 * @throws 目录读不了时（错误原样抛出，由调用方翻成错误码）；`signal` 取消时抛取消的原因
 */
export async function readDirectoryEntries(
  directory: string,
  options: DirectoryReadOptions,
): Promise<SnapshotEntry[]> {
  const { entries, linkIndexes } = await readEntries(directory, options);
  await mapConcurrently(
    linkIndexes,
    { concurrency: LINK_CONCURRENCY, signal: options.signal },
    async (index) => {
      const link = entries[index];
      if (link !== undefined) {
        const target = await linkTargetOf(join(directory, link.name), options.fileSystem);
        entries[index] = snapshotEntryOf(link, target);
      }
    },
  );
  return entries.filter((entry) => 'sortKey' in entry);
}
