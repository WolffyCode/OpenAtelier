import type { Context } from '@openatelier/sdk';
import { cardTypes, components } from './components.ts';
import { quickOpenOverlay } from './quick-open.ts';

/** 插件 id。 */
export const name = 'openatelier.files';

/** 要等组件、卡片类型、弹层的登记表就绪；目录树、看文件的卡和 ⌘P 要用文件服务的代理和到 host 的连接。 */
export const inject = ['components', 'cardTypes', 'overlays', 'hosts', 'fs'];

/** 登记目录树、看文件的组件、目录树的卡片类型和 ⌘P 的弹层；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context): void {
  for (const component of components) {
    ctx.components.register(component);
  }
  for (const cardType of cardTypes) {
    ctx.cardTypes.register(cardType);
  }
  ctx.overlays.register(quickOpenOverlay);
}
