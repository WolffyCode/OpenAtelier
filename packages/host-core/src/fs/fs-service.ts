import { watch } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { userInfo } from 'node:os';
import { posix, win32 } from 'node:path';
import { fsContract, type FsEntry, type FsWatchEvent } from '@openatelier/protocol';
import type { CancelSignal, ServiceImplementation, TopicSink } from '@openatelier/sdk';
import type { RemoteHub } from '../remote/remote-hub.ts';
import type { HostTimers } from '../timers.ts';
import { DirectoryCache, type DirectorySnapshot } from './directory-cache.ts';
import { DirectoryPages } from './directory-pages.ts';
import { entryAt, type FileSystem } from './directory-snapshot.ts';
import { DirectorySuggestions } from './directory-suggestions.ts';
import { changeOfNames, DirectoryWatches, type DirectoryChange } from './directory-watches.ts';
import {
  assertRemovable,
  copyPath,
  createFile,
  movePath,
  type FileOperationContext,
} from './file-operations.ts';
import { readFileContent } from './file-content.ts';
import { FileIndexes } from './file-indexes.ts';
import { iconsOf } from './file-icons.ts';
import { remoteErrorOf } from './fs-errors.ts';
import { normalizeAbsolutePath, type PathRules } from './host-paths.ts';
import { detailsOf, listedEntryOf } from './listed-entry.ts';
import { makeDirectory, statPath, type PathEntryContext } from './path-entries.ts';
import { bootVolumeNameOf, placesOf, VOLUMES_DIRECTORY } from './places.ts';
import { readFinderSidebar } from './finder-sidebar.ts';
import { revealInFileManager } from './reveal.ts';
import { runSystemCommand } from './system-command.ts';
import { taggedEntries } from './tagged.ts';
import { moveToTrash } from './trash.ts';

/** 建文件服务要的东西。 */
export interface FsServiceOptions {
  /** host 的数据目录：里面内部引擎的数据目录不出现在任何结果里。 */
  readonly home: string;
  /** 用户的主目录：个人收藏和目录建议从这里开始。 */
  readonly userHome: string;
  readonly timers: HostTimers;
}

type WatchSink = TopicSink<typeof fsContract.topics.watchDir>;

/** 内部引擎的数据目录在 host 数据目录下的名字。 */
const ENGINE_DIRECTORY_NAME = 'engine';
// 系统的监听起来以后再对一次账；比 macOS 上实测的启动时间长得多，机器忙时也够
const WATCH_CATCH_UP_MS = 500;
const NEVER = new AbortController().signal;
// macOS 的这个目录受隐私保护，后台进程读它会挂住读盘线程（照内部引擎的目录建议）
const MAC_LIBRARY_DIRECTORY_NAME = 'Library';

// 协议给的取消信号不依赖平台；Node 的文件接口、Promise 等待都认 AbortSignal，在这里接上
function abortSignalOf(signal: CancelSignal): AbortSignal {
  const controller = new AbortController();
  signal.onCancel(() => controller.abort(new Error('调用方取消了')));
  return controller.signal;
}

async function pathRulesOf(platform: NodeJS.Platform, fileSystem: FileSystem): Promise<PathRules> {
  if (platform === 'win32') {
    return { path: win32 };
  }
  if (platform !== 'darwin') {
    return { path: posix };
  }
  return {
    path: posix,
    rootVolumeName: await bootVolumeNameOf(fileSystem),
    volumesDirectory: VOLUMES_DIRECTORY,
  };
}

interface WatchContext {
  readonly entries: PathEntryContext;
  readonly excludedPaths: ReadonlySet<string>;
}

async function watchEventAt(path: string, entries: PathEntryContext): Promise<FsWatchEvent> {
  try {
    const entry = await entryAt(path, entries);
    const details = await detailsOf(path, entry, entries.fileSystem);
    return { kind: 'upsert', entry: listedEntryOf(path, entry, details) };
  } catch {
    // 看不到这一项就是它不在了（删了、改名走了）
    return { kind: 'remove', path };
  }
}

// 一批变化逐项去看现在的样子：还在的推 upsert，不在了的推 remove；太多、或者目录本身没了推 reset
async function pushChanges(
  change: DirectoryChange,
  target: { readonly directory: string; readonly sink: WatchSink },
  context: WatchContext,
): Promise<void> {
  const { directory, sink } = target;
  if (change.kind !== 'names') {
    sink.push({ kind: 'reset' });
    return;
  }
  const { path } = context.entries.rules;
  for (const name of change.names) {
    const entryPath = path.join(directory, name);
    if (context.excludedPaths.has(entryPath)) {
      continue;
    }
    const event = await watchEventAt(entryPath, context.entries);
    // macOS 在目录自己的信息变了时报的是目录自己的名字：里面没有这一项就不是真的删了什么
    const isOwnNameEcho = event.kind === 'remove' && name === path.basename(directory);
    if (!isOwnNameEcho) {
      sink.push(event);
    }
  }
}

// 两次读取结果之间多了、少了的名字
function namesChangedBetween(before: DirectorySnapshot, after: DirectorySnapshot): string[] {
  const beforeNames = new Set(before.entries.map((entry) => entry.name));
  const afterNames = new Set(after.entries.map((entry) => entry.name));
  const added = [...afterNames].filter((name) => !beforeNames.has(name));
  const removed = [...beforeNames].filter((name) => !afterNames.has(name));
  return [...added, ...removed];
}

/**
 * 开始看一个目录，返回停止的函数。系统的监听是异步起来的（macOS 实测通常 1 毫秒，机器忙时更久），起来之前的变化收不到：
 * 订阅时先记下目录里有哪些项，过一会儿再读一次，对不上的当成一批变化补上，「先订再列」才真的不漏。
 * @throws `RemoteError`：不存在、不是目录 `NOT_FOUND`，没权限 `PERMISSION_DENIED`
 */
async function watchDirectory(
  directory: string,
  parts: {
    readonly cache: DirectoryCache;
    readonly watches: DirectoryWatches;
    readonly timers: HostTimers;
  },
  listener: (change: DirectoryChange) => void,
): Promise<() => void> {
  const baseline = await parts.cache.open(directory, NEVER);
  let stopWatching: () => void;
  try {
    stopWatching = parts.watches.watch(directory, listener);
  } catch (error) {
    throw remoteErrorOf(error, directory);
  }
  let isStopped = false;
  const cancelCatchUp = parts.timers.schedule(() => {
    void parts.cache.open(directory, NEVER).then(
      (current) => !isStopped && listener(changeOfNames(namesChangedBetween(baseline, current))),
      // 再读不出来多半是目录没了，让订阅方重读去看
      () => !isStopped && listener({ kind: 'overflow' }),
    );
  }, WATCH_CATCH_UP_MS);
  return () => {
    isStopped = true;
    cancelCatchUp();
    stopWatching();
  };
}

type FsMethods = ServiceImplementation<typeof fsContract>['methods'];

/**
 * 对整个文件夹开一个递归监听（macOS 上是 FSEvents，一个文件夹一个），给文件清单用（需求 0076）。
 * 系统说不清哪里变了、或者监听出错（比如文件夹被删）时交 `null`，清单整个重建。
 */
function watchFolderTree(root: string, onChange: (relative: string | null) => void): () => void {
  const watcher = watch(root, { persistent: false, recursive: true }, (_event, filename) =>
    onChange(filename),
  );
  watcher.on('error', () => onChange(null));
  return () => watcher.close();
}

type OperationMethod = 'mkdir' | 'createFile' | 'move' | 'copy' | 'trash' | 'reveal';

/**
 * 改盘上东西的五个方法（建文件夹、建空文件、挪、拷、移到废纸篓，需求 0046），和在文件管理器里显示。
 * 删东西只有移到废纸篓（需求 0071）。改完马上记进文件清单，下一次找就对得上，不等监听报（需求 0079）。
 */
function operationMethods(
  entries: PathEntryContext & Pick<FileOperationContext, 'protectedPaths'>,
  system: { readonly platform: NodeJS.Platform; readonly fileIndexes: FileIndexes },
): Pick<FsMethods, OperationMethod> {
  const { platform, fileIndexes } = system;
  const operations: FileOperationContext = {
    ...entries,
    moveToTrash: (path) => moveToTrash(path, platform),
  };
  const noted = async (writing: Promise<FsEntry>, before: readonly string[] = []) => {
    const entry = await writing;
    fileIndexes.noteChanged([...before, entry.path]);
    return entry;
  };
  return {
    mkdir: (input) => noted(makeDirectory(input, entries)),
    createFile: (input) => noted(createFile(input, operations)),
    move: (input) => noted(movePath(input, operations), [input.source]),
    copy: (input) => noted(copyPath(input, operations)),
    trash: async (input) => {
      const path = normalizeAbsolutePath(input.path, operations.rules);
      assertRemovable(path, operations);
      await operations.moveToTrash(path);
      fileIndexes.noteChanged([path]);
      return {};
    },
    reveal: async (input) => {
      const { path } = await statPath(input.path, operations);
      await revealInFileManager(path, { platform, run: runSystemCommand });
      return {};
    },
  };
}

/** 左栏的两个方法（需求 0060）：个人收藏、位置、标签，和按标签找。Mac 上读访达侧栏、问 Spotlight。 */
function sidebarMethods(system: {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly entries: PathEntryContext;
}): Pick<FsMethods, 'places' | 'tagged'> {
  const { platform, entries } = system;
  // 访达侧栏是登录这台 Mac 的那个人的；host 服务的主目录不是他的（测试把 HOME 指到临时目录）就不读，不列出别处的目录
  const isAccountHome = system.home === userInfo().homedir;
  return {
    places: () =>
      placesOf({
        platform,
        path: entries.rules.path,
        home: system.home,
        fileSystem: entries.fileSystem,
        readFinderSidebar: isAccountHome ? () => readFinderSidebar(runSystemCommand) : undefined,
      }),
    tagged: (input, call) =>
      taggedEntries(
        input.tag,
        { platform, run: runSystemCommand, entries },
        abortSignalOf(call.signal),
      ),
  };
}

/** 读一项里面的东西：系统给它的图标（需求 0070）、文件内容（需求 0072）。 */
function itemMethods(system: {
  readonly platform: NodeJS.Platform;
  readonly rules: PathRules;
  readonly timers: HostTimers;
}): Pick<FsMethods, 'icons' | 'read'> {
  const { platform, rules, timers } = system;
  return {
    icons: (input, call) =>
      iconsOf(input, { platform, run: runSystemCommand, rules }, abortSignalOf(call.signal)),
    read: (input, call) =>
      readFileContent(
        input.path,
        { fileSystem: nodeFs, rules, timers },
        abortSignalOf(call.signal),
      ),
  };
}

/** 往下走一大片目录找东西的两样：边打边出的目录建议，和各个文件夹的文件清单（需求 0076）。 */
interface Searchers {
  readonly suggestions: DirectorySuggestions;
  readonly fileIndexes: FileIndexes;
}

/** 两样都绕开内部引擎的数据目录和受隐私保护的目录（macOS 读 `~/Library` 会挂住读盘线程）。 */
function searchersOf(system: {
  readonly entries: PathEntryContext;
  readonly timers: HostTimers;
  readonly userHome: string;
  readonly engineDirectory: string;
}): Searchers {
  const { entries, timers, userHome, engineDirectory } = system;
  const { rules } = entries;
  const excludedPaths = entries.hasPackages
    ? [engineDirectory, rules.path.join(userHome, MAC_LIBRARY_DIRECTORY_NAME)]
    : [engineDirectory];
  const suggestions = new DirectorySuggestions({
    fileSystem: nodeFs,
    rules,
    home: userHome,
    timers,
    excludedPaths,
  });
  const fileIndexes = new FileIndexes({
    entries,
    timers,
    excludedPaths: new Set(excludedPaths),
    startWatcher: watchFolderTree,
  });
  return { suggestions, fileIndexes };
}

function searchMethods(searchers: Searchers): Pick<FsMethods, 'suggest' | 'findFiles'> {
  const { suggestions, fileIndexes } = searchers;
  return {
    suggest: async (input, call) => ({
      items: await suggestions.suggest(input, abortSignalOf(call.signal)),
    }),
    findFiles: (input, call) => fileIndexes.find(input, abortSignalOf(call.signal)),
  };
}

/**
 * 在 `hub` 上提供文件服务 `fs`：直接用 Node 读这台电脑的硬盘，不经内部引擎。
 * 由 host-core 自己提供，跟内置的 `host` 服务一样，不经插件。
 */
export async function provideFsService(hub: RemoteHub, options: FsServiceOptions): Promise<void> {
  const { timers, userHome } = options;
  const platform = process.platform;
  const rules = await pathRulesOf(platform, nodeFs);
  const engineDirectory = rules.path.join(options.home, ENGINE_DIRECTORY_NAME);
  const excludedPaths = new Set([engineDirectory]);
  const hasPackages = platform === 'darwin';
  const cache = new DirectoryCache({
    fileSystem: nodeFs,
    timers,
    hasPackages,
    // Windows 上目录的修改时间不一定随里面的增删变（照内部引擎的目录建议）
    canTrustDirectoryTimes: platform !== 'win32',
    excludedPaths,
  });
  const pages = new DirectoryPages({ cache, fileSystem: nodeFs, rules });
  const watches = new DirectoryWatches({
    fileSystem: nodeFs,
    timers,
    // 监听不拖住进程退出
    startWatcher: (path) => watch(path, { persistent: false }),
  });
  const entryContext: PathEntryContext = { fileSystem: nodeFs, rules, hasPackages };
  const operations = { ...entryContext, protectedPaths: [userHome, options.home] };
  const watchContext: WatchContext = { entries: entryContext, excludedPaths };
  const searchers = searchersOf({ entries: entryContext, timers, userHome, engineDirectory });
  hub.provide(fsContract, {
    methods: {
      list: (input, call) => pages.list(input, abortSignalOf(call.signal)),
      stat: (input) => statPath(input.path, entryContext),
      ...sidebarMethods({ platform, home: userHome, entries: entryContext }),
      ...itemMethods({ platform, rules, timers }),
      ...searchMethods(searchers),
      ...operationMethods(operations, { platform, fileIndexes: searchers.fileIndexes }),
    },
    topics: {
      watchDir: async (args, _request, sink) => {
        const directory = normalizeAbsolutePath(args.path, rules);
        // 一批一批按顺序推：前一批还在逐项看时来了下一批，排在它后面；推不下去了让订阅方重订
        let pushing = Promise.resolve();
        const stop = await watchDirectory(directory, { cache, watches, timers }, (change) => {
          pushing = pushing
            .then(() => pushChanges(change, { directory, sink }, watchContext))
            .catch(() => sink.reset());
        });
        return { opening: { mode: 'snapshot', data: {} }, dispose: stop };
      },
    },
  });
}
