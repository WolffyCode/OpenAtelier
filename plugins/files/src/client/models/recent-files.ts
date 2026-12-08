// 最近打开的文件的规矩（需求 0092）：⌘P 空着时列出来，有字时对上的排最前（效果稿照 VS Code）。按打开的文件夹分开记，
// 新的在前、同一个文件只留一条、每个文件夹最多 20 条；最多记 10 个文件夹，最近在里面打开过文件的在前。
// 存在插件状态 recentFilesState 里（需求 0115）：一份最大 1 MiB，每项带着各级目录，10 × 20 项远在上限以内
import type { FsFoundItem } from '@openatelier/sdk';
import type { RecentFilesOfFolder } from '../../shared/index.ts';

const RECENT_FILES_MAX = 20;
const RECENT_FILE_FOLDERS_MAX = 10;

/** 又打开了一个文件：放到最前面，原来有它的那条去掉，多了丢掉最早的。 */
export function withOpenedFile(files: readonly FsFoundItem[], opened: FsFoundItem): FsFoundItem[] {
  const others = files.filter((file) => file.path !== opened.path);
  return [{ ...opened, hits: [] }, ...others].slice(0, RECENT_FILES_MAX);
}

/** 在 `root` 这个文件夹里又打开了一个文件：这个文件夹挪到最前面，多了丢掉最早用过的文件夹。 */
export function withOpenedIn(
  folders: readonly RecentFilesOfFolder[],
  opened: { readonly root: string; readonly file: FsFoundItem },
): RecentFilesOfFolder[] {
  const files = withOpenedFile(recentFilesIn(folders, opened.root), opened.file);
  const others = folders.filter((folder) => folder.root !== opened.root);
  return [{ root: opened.root, files }, ...others].slice(0, RECENT_FILE_FOLDERS_MAX);
}

/** `root` 这个文件夹里最近打开的文件，新的在前；没记过时是空的。 */
export function recentFilesIn(
  folders: readonly RecentFilesOfFolder[],
  root: string,
): readonly FsFoundItem[] {
  return folders.find((folder) => folder.root === root)?.files ?? [];
}
