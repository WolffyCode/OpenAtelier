import type { PagePluginContext } from '@openatelier/sdk';
import { configComponent } from './config-component.ts';

/** 登记配置卡；插件卸掉时登记自动撤掉。 */
export function apply(ctx: PagePluginContext): void {
  ctx.components.register(configComponent);
}
