import type { SettingsTabRegistryService, SystemSettingsTab } from '@openatelier/client-core';
import {
  appearanceConfig,
  defineComponent,
  defineSettingsTab,
  keyboardSettingsOf,
  type AppearanceApi,
  type Context,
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

// 页签和组件的 id 还是设置插件时的样子：以后设置改造成系统插件，id 不用再变（需求 0235）
const SYSTEM_SETTINGS_NAME = 'openatelier.settings';
/**
 * 要等组件、配置、打开请求就绪；版本号、插件接口级别、键盘按哪个系统认从 `ctx.app` 拿。本机 host 的连接可有可无，模型里用
 * `ctx.get('hosts')` 看有没有。插件表、外观、命令和键经内核的门面拿，装的时候交进来（{@link SystemSettingsLinks}）。
 */
const SYSTEM_SETTINGS_INJECT = ['components', 'config', 'app', 'open'];

/**
 * 设置要的内核门面（需求 0283）：插件表和市场、外观、命令和键。现在壳子从内核拿了交进来，设置变成插件以后（0269）换成插件自己
 * `ctx.services.use` 拿，模型不用改。
 */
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
  ctx: Context,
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

/** 登记四个页签用的组件，返回要交给系统页签登记口的「通用」「外观」「快捷键」「插件」四个页签。 */
function systemTabsOf(ctx: Context, links: SystemSettingsLinks): readonly SystemSettingsTab[] {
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

/**
 * 壳子登记设置的四个系统页签（需求 0235）：不经插件加载器，0 个插件时设置也打得开。在根上起一个没有插件身份的 cordis 插件
 * 登记；配置的读写按壳子算。兑现时已经登记好；这个插件停掉时组件和页签一起撤掉。入口在装插件之前、要的服务都放好以后调。
 * 出错只影响设置的系统组：记一条日志，系统组空着，软件照常起来，所以总是兑现。
 */
export async function installSystemSettings(
  root: Context,
  settingsTabs: SettingsTabRegistryService,
  links: SystemSettingsLinks,
): Promise<void> {
  try {
    await registerOnRoot(root, settingsTabs, links);
  } catch (error: unknown) {
    root.logger('settings').error('设置的系统页签没登记上', error);
  }
}

/**
 * 在根上起登记系统页签的 cordis 插件。
 * @throws（Promise 失败）要的服务还没放到根上时（不然会一直等下去），登记出错时
 */
function registerOnRoot(
  root: Context,
  settingsTabs: SettingsTabRegistryService,
  links: SystemSettingsLinks,
): Promise<void> {
  const missing = SYSTEM_SETTINGS_INJECT.filter((name) => root.get(name) === undefined);
  if (missing.length > 0) {
    return Promise.reject(new Error(`要的服务还没就绪：${missing.join('、')}`));
  }
  return new Promise((resolve, reject) => {
    root.plugin({
      name: SYSTEM_SETTINGS_NAME,
      inject: SYSTEM_SETTINGS_INJECT,
      apply: (ctx: Context) => {
        try {
          for (const tab of systemTabsOf(ctx, links)) {
            ctx.effect(() => settingsTabs.registerSystem(tab), `系统设置页签 ${tab.definition.id}`);
          }
          resolve();
        } catch (error: unknown) {
          reject(error);
          // 照样抛给 cordis：这个插件记成没起来，已经登记的跟着撤掉
          throw error;
        }
      },
    });
  });
}
