// 选择器的剪贴板（需求 0047）。剪贴板是选择器自己记的，不碰系统剪贴板：后台不一定在这台电脑上。贴的规则在 sdk 的 file-paste
import type { ClipboardMode, FileItem, HostId } from '@openatelier/sdk';

/** 剪贴板里的东西：哪台电脑上的哪几项，是拷贝的还是剪切的。换了电脑就不能贴。 */
export interface PickerClipboard {
  readonly hostId: HostId;
  readonly mode: ClipboardMode;
  readonly items: readonly FileItem[];
}

/**
 * 选择器的剪贴板放在哪：插件装上时建一格，这个插件开的每个选择器共用，关了再开还能贴。它不进插件状态（需求 0116）：
 * 记的是文件操作做到一半的东西，不是要跨重开记住的记忆。
 */
export interface PickerClipboardSlot {
  current: PickerClipboard | null;
}
