import {
  appearanceConfig,
  defineComponent,
  defineSettingsTab,
  keyboardSettingsOf,
  type AppearanceApi,
  type ConfigStore,
  type PagePluginContext,
  type PluginMarketApi,
  type ShortcutCatalog,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { appearanceModelOf } from './models/appearance.ts';
import { appearanceSearchItems } from './models/appearance-search.ts';
import { createGeneralModel, generalSearchItems } from './models/general.ts';
import {
  createShortcutGroupModel,
  SHORTCUT_GROUP_KIND,
  shortcutOwnersModelOf,
  shortcutSearchItems,
} from './models/shortcuts.ts';
import { isNeverDirty } from './never-dirty.ts';
import { PLUGINS_TAB_ID, pluginsTabOf } from './plugins-tab.ts';
import type { SystemSettingsTab } from './registry/settings-tab-registry.ts';
import { AppearanceView } from './views/appearance-view.tsx';
import { GeneralView } from './views/general-view.tsx';
import { ShortcutGroupView, ShortcutOwnersView } from './views/shortcut-views.tsx';

/** 四个系统页签的 id：从外面打开设置到某个页签时用（需求 0235）。 */
export const SYSTEM_SETTINGS_TABS = {
  general: 'openatelier.settings/general-tab',
  appearance: 'openatelier.settings/appearance-tab',
  shortcuts: 'openatelier.settings/shortcuts-tab',
  plugins: PLUGINS_TAB_ID,
} as const;

/**
 * 登记四个页签要的：登记组件、软件的版本和接口级别、键盘按哪个系统认（`ctx.app`），搜索时读配置（`client-config` 门面，只读不订）。
 */
export type SystemTabsContext = Pick<PagePluginContext, 'components' | 'app'> & {
  readonly config: ConfigStore;
};

/** 模型要的内核门面（需求 0283）：插件表和市场、外观、命令和键。插件 `apply` 里经 `ctx.services.use` 拿好交进来（需求 0269）。 */
export interface SystemSettingsLinks {
  readonly pluginMarket: PluginMarketApi;
  readonly appearance: AppearanceApi;
  readonly shortcuts: Pick<ShortcutCatalog, 'list' | 'subscribe'>;
}
// 系统页签之间留空，以后插进来的不用挪别人
const GENERAL_ORDER = 10;
const APPEARANCE_ORDER = 20;
const SHORTCUTS_ORDER = 30;
const GENERAL_ICON = 'sliders';
const APPEARANCE_ICON = 'palette';
const SHORTCUTS_ICON = 'keyboard';

/** 「快捷键」页签：登记速查和一处的表两个组件，搜索列全部命令和键（需求 0081）。 */
function shortcutsTabOf(
  ctx: SystemTabsContext,
  shortcuts: SystemSettingsLinks['shortcuts'],
): SystemSettingsTab {
  const { keyboardPlatform } = ctx.app;
  const shortcutOwners = defineComponent({
    model: shortcutOwnersModelOf(shortcuts),
    views: { web: webView(ShortcutOwnersView) },
    tab: {
      title: () => messages.ref('shortcuts'),
      icon: () => SHORTCUTS_ICON,
      isDirty: isNeverDirty,
    },
    // 一处的表至少要宽表那一档，撑满时更宽（需求 0081）
    opens: { [SHORTCUT_GROUP_KIND]: { target: 'next', width: 'wide' } },
  });
  // 改键在一处的表里展开，要知道键盘按哪个系统认（需求 0081）
  const shortcutGroup = defineComponent({
    model: createShortcutGroupModel(keyboardPlatform, shortcuts),
    views: { web: webView(ShortcutGroupView) },
    tab: {
      title: (state) => state.group?.title ?? state.owner,
      icon: () => SHORTCUTS_ICON,
      isDirty: isNeverDirty,
    },
    accepts: [SHORTCUT_GROUP_KIND],
  });
  ctx.components.register(shortcutOwners);
  ctx.components.register(shortcutGroup);
  const shortcutsTab = defineSettingsTab({
    id: SYSTEM_SETTINGS_TABS.shortcuts,
    title: messages.ref('shortcuts'),
    icon: SHORTCUTS_ICON,
    color: 'blue',
    // 一打开只有速查，点一处再往右开它的表（需求 0081）
    columns: [{ width: 'list', components: [shortcutOwners.id] }],
    search: () =>
      shortcutSearchItems(shortcuts.list(), keyboardSettingsOf(ctx.config, keyboardPlatform)),
  });
  return { definition: shortcutsTab, order: SHORTCUTS_ORDER };
}

/** 登记四个页签用的组件，返回要交给页签登记表的「通用」「外观」「快捷键」「插件」四个页签。 */
export function systemTabsOf(
  ctx: SystemTabsContext,
  links: SystemSettingsLinks,
): readonly SystemSettingsTab[] {
  const { version, pluginApi } = ctx.app;
  const appearance = defineComponent({
    model: appearanceModelOf(links.appearance),
    views: { web: webView(AppearanceView) },
    tab: {
      title: () => messages.ref('appearance'),
      icon: () => APPEARANCE_ICON,
      isDirty: isNeverDirty,
    },
  });

  const general = defineComponent({
    model: createGeneralModel({ version, api: pluginApi.level }),
    views: { web: webView(GeneralView) },
    tab: { title: () => messages.ref('general'), icon: () => GENERAL_ICON, isDirty: isNeverDirty },
  });
  ctx.components.register(general);
  ctx.components.register(appearance);
  const generalTab = defineSettingsTab({
    id: SYSTEM_SETTINGS_TABS.general,
    title: messages.ref('general'),
    icon: GENERAL_ICON,
    color: 'teal',
    columns: [{ width: 'form', components: [general.id] }],
    search: () => generalSearchItems(version),
  });
  const appearanceTab = defineSettingsTab({
    id: SYSTEM_SETTINGS_TABS.appearance,
    title: messages.ref('appearance'),
    icon: APPEARANCE_ICON,
    color: 'purple',
    columns: [{ width: 'form', components: [appearance.id] }],
    search: () => appearanceSearchItems(ctx.config.get(appearanceConfig), links.appearance),
  });
  return [
    { definition: generalTab, order: GENERAL_ORDER },
    { definition: appearanceTab, order: APPEARANCE_ORDER },
    shortcutsTabOf(ctx, links.shortcuts),
    pluginsTabOf(ctx, links.pluginMarket),
  ];
}
