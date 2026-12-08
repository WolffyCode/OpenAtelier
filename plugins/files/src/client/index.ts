import type { Context } from '@openatelier/sdk';
import { cardTypes, components } from './components.ts';
import { messages } from '../../i18n/messages.ts';
import {
  openQuickOpen,
  QUICK_OPEN_KEYS,
  QUICK_OPEN_SHORTCUT_ID,
  quickOpenOverlay,
} from './quick-open.ts';

/**
 * 要等组件、卡片类型、弹层、快捷键的登记表就绪；目录树、看文件的卡和 ⌘P 要用文件服务的代理和到 host 的连接；
 * 目录树打开文件要打开服务、打开文件夹要文件选择器，拷贝路径要写系统剪贴板，最近打开记在插件状态里。
 */
export const inject = [
  'components',
  'cardTypes',
  'overlays',
  'shortcuts',
  'hosts',
  'fs',
  'open',
  'filePicker',
  'clipboard',
  'state',
];

/** 登记目录树、看文件的组件、目录树的卡片类型、⌘P 的弹层和它的全局快捷键；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of components) {
    ctx.components.register(component);
  }
  for (const cardType of cardTypes) {
    ctx.cardTypes.register(cardType);
  }
  ctx.overlays.register(quickOpenOverlay);
  ctx.shortcuts.register({
    id: QUICK_OPEN_SHORTCUT_ID,
    title: messages.ref('quickOpenName'),
    keys: QUICK_OPEN_KEYS,
    run: () => openQuickOpen(ctx),
  });
}
