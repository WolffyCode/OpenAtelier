import type { PagePluginContext } from '@openatelier/sdk';
import { startSettings } from './settings-plugin.ts';
import { systemTabsOf } from './system-tabs.ts';

/** 设置（需求 0269）：照四个系统页签起。 */
export function apply(ctx: PagePluginContext): void {
  startSettings(ctx, systemTabsOf);
}
