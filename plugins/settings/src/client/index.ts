import {
  defineExtensionPoint,
  settingsContributionSchema,
  type PagePluginContext,
} from '@openatelier/sdk';
import { startSettings } from './settings-plugin.ts';
import { systemTabsOf } from './system-tabs.ts';

/**
 * 设置的口子（需求 0270）：别的插件在清单 `contributes.settingsTabs` 里往设置挂页，打包自动给它补上这个口子的版本。设置建左栏、
 * 搜索只读清单那一栏，不经这个口子叫醒谁；口子只管版本（开放的页 id 改名、删页就涨大版本）。
 */
export const settingsPagesPoint = defineExtensionPoint('openatelier.settings/pages', {
  version: '1.0',
  entry: settingsContributionSchema,
});

/** 设置（需求 0269）：照四个系统页签起。 */
export function apply(ctx: PagePluginContext): void {
  startSettings(ctx, systemTabsOf);
}
