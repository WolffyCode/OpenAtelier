import type { Context } from '@openatelier/sdk';
import { cardTypes, components } from './components.ts';

/**
 * 要等组件、卡片类型的登记表就绪；agent对话树要用共享的对话数据、到 host 的连接，对话、目录、文件三个代理，
 * 打开对话要的打开服务，添加项目要的文件选择器，和拷贝要的系统剪贴板。
 */
export const inject = [
  'components',
  'cardTypes',
  'conversations',
  'hosts',
  'agents',
  'workspaces',
  'fs',
  'open',
  'filePicker',
  'clipboard',
];

/** 登记 agent对话树的组件和卡片类型；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of components) {
    ctx.components.register(component);
  }
  for (const cardType of cardTypes) {
    ctx.cardTypes.register(cardType);
  }
}
