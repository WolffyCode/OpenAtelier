import type { Context } from '@openatelier/sdk';
import { cardTypes, components } from './components.ts';
import { choiceControls } from './controls/choice-controls.tsx';

/**
 * 要等组件、卡片类型、渲染器的登记表就绪；agent对话框要用共享的对话数据、到 host 的连接和对话、目录、文件三个代理，挑附件、选目录用
 * 文件选择器，分叉打开新对话用打开服务，拷贝写系统剪贴板。后三个是外壳和入口一直提供的核心服务，写全是为了让
 * `check:plugins` 看得见用到了哪些服务，启动行为不变。
 */
export const inject = [
  'components',
  'cardTypes',
  'chatRenderers',
  'conversations',
  'hosts',
  'agents',
  'workspaces',
  'fs',
  'filePicker',
  'open',
  'clipboard',
];

/** 登记 agent对话框的组件和卡片类型，以及自带的输入区选择器；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of components) {
    ctx.components.register(component);
  }
  for (const cardType of cardTypes) {
    ctx.cardTypes.register(cardType);
  }
  for (const control of choiceControls) {
    ctx.chatRenderers.addComposerControl(control);
  }
}
