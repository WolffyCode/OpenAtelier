// 最近打开的文件（需求 0089）：⌘P 空着时列出来，有字时对上的排最前（效果稿照 VS Code）。按打开的文件夹分开记，
// 新的在前、同一个文件只留一条、最多 20 条；先记在这一页的内存里，插件状态存储 ctx.state 进来以后跟最近打开的文件夹一起换
import type { FsFoundItem } from '@openatelier/sdk';

const RECENT_FILES_MAX = 20;

/** 记最近打开的文件：按文件夹记、按文件夹读。 */
export interface RecentFiles {
  remember(root: string, file: FsFoundItem): void;
  of(root: string): readonly FsFoundItem[];
}

/** 又打开了一个文件：放到最前面，原来有它的那条去掉，多了丢掉最早的。 */
export function withOpenedFile(files: readonly FsFoundItem[], opened: FsFoundItem): FsFoundItem[] {
  const others = files.filter((file) => file.path !== opened.path);
  return [{ ...opened, hits: [] }, ...others].slice(0, RECENT_FILES_MAX);
}

function createRecentFiles(): RecentFiles {
  const byRoot = new Map<string, readonly FsFoundItem[]>();
  return {
    remember: (root, file) => {
      byRoot.set(root, withOpenedFile(byRoot.get(root) ?? [], file));
    },
    of: (root) => byRoot.get(root) ?? [],
  };
}

const pageRecentFiles = createRecentFiles();

/** 这一页最近打开的文件，所有目录树卡和 ⌘P 共用一份。 */
export function recentFilesOf(): RecentFiles {
  return pageRecentFiles;
}
