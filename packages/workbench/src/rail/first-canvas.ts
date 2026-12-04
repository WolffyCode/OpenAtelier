import type { Locale } from '@openatelier/sdk';
import { messages } from '../messages.ts';

const HOME_ICON = 'house';

/**
 * 首次打开时预置的那张画布：叫「主页」，用主页图标。
 * 它跟别的画布一样能改名、换图标、删除、排序，「主页」只是它的名字。
 */
export function firstCanvasOf(locale: Locale): { readonly name: string; readonly icon: string } {
  return { name: messages.pick(locale).homeCanvasName, icon: HOME_ICON };
}
