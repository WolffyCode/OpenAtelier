// 拷贝、剪切、粘贴、拖动（需求 0083）：剪贴板记着哪几项，贴或者放下时一项一项拷过去、挪过去；
// 重名时停在那一项上等用户答「保留两者 / 替换 / 停止」。贴的规则跟文件选择器同一份（sdk 的 file-paste）
import type { ClipboardMode, FileItem, PasteMode } from '@openatelier/sdk';

/** 剪贴板：拷贝的还是剪切的、哪几项。每张目录树卡自己记，不碰系统剪贴板（后台不一定在这台电脑上）。 */
export interface TreeClipboard {
  readonly mode: ClipboardMode;
  readonly items: readonly FileItem[];
}

/** 一批里的一项：把它放进哪个文件夹。 */
export interface TransferStep {
  readonly item: FileItem;
  readonly directory: string;
}

/** 放好的一项：原来是哪一项、现在的路径、是不是替换掉了那里的同名项（撤销要看）。 */
export interface PlacedItem {
  readonly from: FileItem;
  readonly path: string;
  readonly isReplacing: boolean;
}

/** 正在拷、挪的一批：做到第几项、放好了哪些，停在重名上时是那一项的名字。 */
export interface TreeTransfer {
  readonly mode: PasteMode;
  readonly steps: readonly TransferStep[];
  readonly nextStep: number;
  readonly placed: readonly PlacedItem[];
  readonly conflict: string | null;
  /** 是从剪贴板贴的：剪切的贴完了清掉剪贴板。 */
  readonly isFromClipboard: boolean;
  /** 界面语言里的「副本」：拷回原来的文件夹时叫「名字 副本」。 */
  readonly copyWord: string;
}

/** 新开一批：这几项都放进 `directory`。 */
export function transferOf(
  items: readonly FileItem[],
  plan: Pick<TreeTransfer, 'mode' | 'isFromClipboard' | 'copyWord'> & {
    readonly directory: string;
  },
): TreeTransfer {
  const { directory, ...rest } = plan;
  return {
    ...rest,
    steps: items.map((item) => ({ item, directory })),
    nextStep: 0,
    placed: [],
    conflict: null,
  };
}

/** 这一行是不是剪切了、还没贴：画淡一点。 */
export function isCutPath(clipboard: TreeClipboard | null, path: string): boolean {
  return clipboard?.mode === 'cut' && clipboard.items.some((item) => item.path === path);
}
