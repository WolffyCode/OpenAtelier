import type { Context } from '@openatelier/sdk';
import { states } from '../shared/index.ts';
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

// 插件装上就订着自己的状态，值到了什么都不用做：订着本身就是目的
function keepSubscribed(): void {}

/** 登记目录树、看文件的组件、目录树的卡片类型、⌘P 的弹层和它的全局快捷键，订着自己的状态；插件卸掉时都自动撤掉。 */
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
  // ⌘P 一打开就要同步读最近打开的文件（需求 0115）：状态第一次 get、watch 才向 host 订，等到那时，本地没留过的新窗口
  // 头一回用不上 host 上记着的。装上就订，本机 host 一连上值就到；订阅跟着插件，卸掉时自动撤
  for (const each of states) {
    ctx.state.watch(each, keepSubscribed);
  }
}
