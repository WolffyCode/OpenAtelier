// 最近打开的文件夹（需求 0087）：目录树卡没打开文件夹时列出来，点一下就打开（效果稿主人看过，照 openidea 的欢迎页）。
// 新打开的放最前面、同一个文件夹只留一条、最多 5 条。存在插件状态里：d0676546 在加 ctx.state（存在 host 上，两个窗口共用），
// 进 alpha 之前先记在这一页的内存里，刷新就没了（跟文件选择器的「最近选过的目录」一样）
import type { Context } from '@openatelier/sdk';

/** 一个最近打开的文件夹：本机上的路径、显示的名字（host 给的）、什么时候打开的（ISO 时间）。 */
export interface RecentFolder {
  readonly path: string;
  readonly name: string;
  readonly openedAt: string;
}

const RECENT_FOLDERS_MAX = 5;

/** 又打开了一个文件夹：放到最前面，原来有它的那条去掉，多了丢掉最早的。 */
export function withOpened(recents: readonly RecentFolder[], opened: RecentFolder): RecentFolder[] {
  const others = recents.filter((recent) => recent.path !== opened.path);
  return [opened, ...others].slice(0, RECENT_FOLDERS_MAX);
}

/** 从列表里去掉一个文件夹（悬停出来的 ×）。 */
export function withoutFolder(recents: readonly RecentFolder[], path: string): RecentFolder[] {
  return recents.filter((recent) => recent.path !== path);
}

/** 最近打开的文件夹存在哪：读、整份换掉、听变化（别的卡、别的窗口改了也通知）。 */
export interface RecentFoldersStore {
  get(): readonly RecentFolder[];
  update(change: (current: readonly RecentFolder[]) => readonly RecentFolder[]): Promise<void>;
  watch(listener: () => void): () => void;
}

function createMemoryRecentFolders(): RecentFoldersStore {
  let folders: readonly RecentFolder[] = [];
  const listeners = new Set<() => void>();
  return {
    get: () => folders,
    update: (change) => {
      folders = change(folders);
      for (const listener of listeners) {
        listener();
      }
      return Promise.resolve();
    },
    watch: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const pageRecentFolders = createMemoryRecentFolders();

/** 最近打开的文件夹存在哪：现在是这一页内存里所有目录树卡共用的一份；ctx.state 进来以后换成存在 host 上的，只改这里。 */
export function recentFoldersOf(_ctx: Context): RecentFoldersStore {
  return pageRecentFolders;
}
