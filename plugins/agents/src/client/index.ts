import type { Context } from '@openatelier/sdk';
import { cardTypes, components } from './components.ts';
import { choiceControls } from './controls/choice-controls.tsx';

/** 插件 id。 */
export const name = 'openatelier.agents';

/** 要等组件、卡片类型、渲染器的登记表就绪；对话卡要用共享的对话数据、到 host 的连接和对话、目录两个代理。 */
export const inject = [
  'components',
  'cardTypes',
  'chatRenderers',
  'conversations',
  'hosts',
  'agents',
  'workspaces',
  'fs',
];

/** 登记对话树、对话卡的组件和卡片类型，以及自带的输入区选择器；插件卸掉时登记自动撤掉。 */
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
