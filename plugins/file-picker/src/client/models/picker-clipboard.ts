// 选择器的剪贴板（需求 0047）。剪贴板是选择器自己记的，不碰系统剪贴板：后台不一定在这台电脑上。贴的规则在 sdk 的 file-paste
import type { ClipboardMode, FileItem, HostId } from '@openatelier/sdk';

/** 剪贴板里的东西：哪台电脑上的哪几项，是拷贝的还是剪切的。换了电脑就不能贴。 */
export interface PickerClipboard {
  readonly hostId: HostId;
  readonly mode: ClipboardMode;
  readonly items: readonly FileItem[];
}
