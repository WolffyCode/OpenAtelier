import type { Locale } from '@openatelier/sdk';
import { canvasMessages } from '../canvas/canvas-messages.ts';

const HOME_ICON = 'house';
const UNREADABLE_ICON = 'alert';

/**
 * 首次打开时预置的那张画布：叫「主页」，用主页图标。
 * 它跟别的画布一样能改名、换图标、删除、排序，「主页」只是它的名字。
 */
export function firstCanvasOf(locale: Locale): { readonly name: string; readonly icon: string } {
  return { name: canvasMessages.pick(locale).homeCanvasName, icon: HOME_ICON };
}

/** 画布记录读不出来、连名字和图标也认不出来时，画布列表里显示的名字和图标。 */
export function unreadableCanvasOf(locale: Locale): {
  readonly name: string;
  readonly icon: string;
} {
  return { name: canvasMessages.pick(locale).unreadableCanvasName, icon: UNREADABLE_ICON };
}
