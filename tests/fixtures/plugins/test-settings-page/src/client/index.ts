import type { PagePluginContext } from '@openatelier/sdk';
import { settingsComponents } from './components.ts';

/** 登记挂进设置的几份内容；设置点开那一页时内核才按 `component:` 叫醒这个插件。 */
export function apply(ctx: PagePluginContext): void {
  for (const component of settingsComponents) {
    ctx.components.register(component);
  }
}
