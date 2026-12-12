// 最近打开的文件夹的规矩（需求 0087）：目录树卡没打开文件夹时列出来，点一下就打开（效果稿主人看过，照 openidea 的欢迎页）。
// 新打开的放最前面、同一个文件夹只留一条、最多 5 条。存在插件状态 recentFoldersState 里（需求 0115）
import type { RecentFolder } from '../../shared/index.ts';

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
