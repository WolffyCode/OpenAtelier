import type { Context } from '@openatelier/sdk';
import { components } from './components.ts';
import { choiceControls } from './controls/choice-controls.tsx';

/**
 * 要等组件、渲染器的登记表就绪；对话卡要用共享的对话数据、到 host 的连接和对话、目录、文件三个代理，拷贝写系统剪贴板。
 */
export const inject = [
  'components',
  'chatRenderers',
  'conversations',
  'hosts',
  'agents',
  'workspaces',
  'fs',
  'clipboard',
];

/** 登记对话卡的组件，以及自带的输入区选择器；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of components) {
    ctx.components.register(component);
  }
  for (const control of choiceControls) {
    ctx.chatRenderers.addComposerControl(control);
  }
}
