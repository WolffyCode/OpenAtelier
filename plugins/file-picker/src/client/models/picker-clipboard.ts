// 选择器的剪贴板和粘贴的规则（需求 0047）。剪贴板是选择器自己记的，不碰系统剪贴板：后台不一定在这台电脑上
import type { FsConflictPolicy, HostId } from '@openatelier/sdk';
import { copyName } from './entry-name.ts';

/** 要动的一项：路径、名字、它在哪个目录里、是不是文件夹。路径由后台给，界面不自己拆，所以所在的目录一起记下。 */
export interface FileItem {
  readonly path: string;
  readonly name: string;
  readonly parent: string;
  readonly isFolder: boolean;
}

/** 剪贴板里的东西：哪台电脑上的哪几项，是拷贝的还是剪切的。换了电脑就不能贴。 */
export interface PickerClipboard {
  readonly hostId: HostId;
  readonly mode: 'copy' | 'cut';
  readonly items: readonly FileItem[];
}

/** 贴的时候是拷一份还是挪过来。 */
export type PasteMode = 'copy' | 'move';

/** 贴到哪：拷还是挪、哪个目录、那里已经有哪些名字，和当前语言的「副本」。 */
export interface PasteTarget {
  readonly mode: PasteMode;
  readonly directory: string;
  readonly existingNames: readonly string[];
  readonly copyWord: string;
}

/** 一项贴过去要做什么：不动，或者拷、挪成这个名字；重名时照 `onConflict`。 */
export type PasteStep =
  | { readonly kind: 'skip' }
  | {
      readonly kind: PasteMode;
      readonly name: string;
      readonly onConflict: Extract<FsConflictPolicy, 'fail' | 'keepBoth'>;
    };

/** 粘贴是拷还是挪：剪切的挪过来，拷贝的拷一份；`shouldMove`（⌥⌘V）时不管哪种都挪。 */
export function pasteModeOf(clipboard: PickerClipboard, shouldMove: boolean): PasteMode {
  return shouldMove || clipboard.mode === 'cut' ? 'move' : 'copy';
}

/**
 * 一项贴到一个目录要做什么。贴到别的目录照原名，重名先失败、由界面问用户；拷贝的贴回它原来的目录叫「名字 副本」；
 * 挪回原来的目录等于没动。
 */
export function pasteStepOf(item: FileItem, target: PasteTarget): PasteStep {
  if (item.parent !== target.directory) {
    return { kind: target.mode, name: item.name, onConflict: 'fail' };
  }
  if (target.mode === 'move') {
    return { kind: 'skip' };
  }
  return {
    kind: 'copy',
    name: copyName(item.name, {
      isFolder: item.isFolder,
      existingNames: target.existingNames,
      copyWord: target.copyWord,
    }),
    onConflict: 'keepBoth',
  };
}
