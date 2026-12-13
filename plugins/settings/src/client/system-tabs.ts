import {
  appearanceConfig,
  defineComponent,
  keyboardSettingsOf,
  type AppearanceApi,
  type AppUpdateApi,
  type HostsApi,
  type ConfigStore,
  type PagePluginContext,
  type PluginMarketApi,
  type ShortcutCatalog,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { aboutTabOf } from './about-tab.ts';
import { hostOverviewTabOf } from './host-overview-tab.ts';
import { messages } from './messages.ts';
import { appearanceModelOf } from './models/appearance.ts';
import { appearanceSearchItems, fontsSearchItems } from './models/appearance-search.ts';
import {
  createFontChoiceModel,
  FONT_CHOICE_KIND,
  fontsModelOf,
  fontsRowSummaryOf,
} from './models/fonts.ts';
import { createGeneralModel, generalSearchItems } from './models/general.ts';
import {
  createShortcutGroupModel,
  SHORTCUT_GROUP_KIND,
  shortcutOwnersModelOf,
  shortcutSearchItems,
} from './models/shortcuts.ts';
import { isNeverDirty } from './never-dirty.ts';
import { pluginsTabOf } from './plugins-tab.ts';
import type { SettingsPage } from './registry/settings-page.ts';
import {
  SETTINGS_PAGES,
  type OwnSettingsEntry,
  type SettingsRowSummarySource,
} from './registry/settings-definitions.ts';
import { AppearanceView } from './views/appearance-view.tsx';
import { FontChoiceView } from './views/font-choice-view.tsx';
import { FontsView } from './views/fonts-view.tsx';
import { GeneralView } from './views/general-view.tsx';
import { ShortcutGroupView, ShortcutOwnersView } from './views/shortcut-views.tsx';

/**
 * 登记各页要的：登记组件、软件的版本和接口级别、键盘按哪个系统认（`ctx.app`），配置（`client-config` 门面：搜索时现读，
 * 「外观」那一层「字体」一行订着它跟着变，需求 0287）。
 */
export type SystemTabsContext = Pick<PagePluginContext, 'components' | 'app'> & {
  readonly config: ConfigStore;
};

/** 模型要的内核门面（需求 0283）：插件表和市场、外观、命令和键。插件 `apply` 里经 `ctx.services.use` 拿好交进来（需求 0269）。 */
export interface SystemSettingsLinks {
  readonly pluginMarket: PluginMarketApi;
  readonly appearance: AppearanceApi;
  readonly shortcuts: Pick<ShortcutCatalog, 'list' | 'subscribe'>;
  /** 软件更新（需求 0288，「关于」用）。 */
  readonly appUpdate: AppUpdateApi;
  /** 设置自己的「回上一层」：「关于」的确认那一层取消、被拒时用。 */
  readonly back: () => void;
  /** 主机（需求 0288，「主机 › 概览」用）。 */
  readonly hosts: HostsApi;
  /** 设置自己的「开到某一页」：概览的「去更新」、点一个后台进它的详情。 */
  readonly open: SettingsPage['open'];
}
// 系统组的页、页里的节之间留空，画布、侧边栏以后插进来不用挪别人（需求 0270）
const GENERAL_ORDER = 10;
const APPEARANCE_ORDER = 20;
const SHORTCUTS_ORDER = 30;
const OWN_SECTION_ORDER = 10;
// 「通用」「外观」两页没有自己的内容：原来的内容登记成它们的一节，跟别的插件插进来的节按先后排在一起
const GENERAL_SECTION = 'openatelier.settings/general-section';
const APPEARANCE_SECTION = 'openatelier.settings/appearance-section';
const GENERAL_ICON = 'sliders';
const APPEARANCE_ICON = 'palette';
const SHORTCUTS_ICON = 'keyboard';
const FONTS_ICON = 'palette';

/** 「快捷键」页签：登记速查和一处的表两个组件，搜索列全部命令和键（需求 0081）。 */
function shortcutsTabOf(
  ctx: SystemTabsContext,
  shortcuts: SystemSettingsLinks['shortcuts'],
): OwnSettingsEntry {
  const { keyboardPlatform } = ctx.app;
  const shortcutOwners = defineComponent({
    model: shortcutOwnersModelOf(shortcuts),
    views: { web: webView(ShortcutOwnersView) },
    tab: {
      title: () => messages.ref('shortcuts'),
      icon: () => SHORTCUTS_ICON,
      isDirty: isNeverDirty,
    },
    opens: { [SHORTCUT_GROUP_KIND]: { target: 'next' } },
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
  // 一打开只有速查，点一处再往下开它的表（需求 0081）
  return {
    id: SETTINGS_PAGES.shortcuts,
    place: { kind: 'page', group: 'system' },
    order: SHORTCUTS_ORDER,
    title: messages.ref('shortcuts'),
    icon: SHORTCUTS_ICON,
    content: shortcutOwners.id,
    search: () =>
      shortcutSearchItems(shortcuts.list(), keyboardSettingsOf(ctx.config, keyboardPlatform)),
  };
}

/** 「外观 › 字体」子页（需求 0287）：字体那一层和往下开的挑字体那一层；父页那一行写现在的字体字号。 */
function fontsSubpageOf(ctx: SystemTabsContext, appearance: AppearanceApi): OwnSettingsEntry {
  const fonts = defineComponent({
    model: fontsModelOf(appearance),
    views: { web: webView(FontsView) },
    tab: { title: () => messages.ref('fontPanel'), icon: () => FONTS_ICON, isDirty: isNeverDirty },
    opens: { [FONT_CHOICE_KIND]: { target: 'next' } },
  });
  const fontChoice = defineComponent({
    model: createFontChoiceModel(),
    views: { web: webView(FontChoiceView) },
    tab: {
      title: (state) => messages.ref(state.item),
      icon: () => FONTS_ICON,
      isDirty: isNeverDirty,
    },
    accepts: [FONT_CHOICE_KIND],
  });
  ctx.components.register(fonts);
  ctx.components.register(fontChoice);
  const summary: SettingsRowSummarySource = {
    get: () => fontsRowSummaryOf(ctx.config.get(appearanceConfig)),
    subscribe: (listener) => ctx.config.watch(appearanceConfig, listener),
  };
  return {
    id: SETTINGS_PAGES.fonts,
    place: { kind: 'subpage', parent: SETTINGS_PAGES.appearance },
    title: messages.ref('fontPanel'),
    icon: FONTS_ICON,
    content: fonts.id,
    search: () => fontsSearchItems(ctx.config.get(appearanceConfig)),
    summary,
  };
}

/**
 * 登记设置自己的页用的组件，返回要交给登记表的页和节：「通用」「外观」「快捷键」「关于」「概览」「界面插件」，「通用」「外观」各一节，
 * 「外观」下面的子页「字体」。
 */
export function systemTabsOf(
  ctx: SystemTabsContext,
  links: SystemSettingsLinks,
): readonly OwnSettingsEntry[] {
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
    model: createGeneralModel(),
    views: { web: webView(GeneralView) },
    tab: { title: () => messages.ref('general'), icon: () => GENERAL_ICON, isDirty: isNeverDirty },
  });
  ctx.components.register(general);
  ctx.components.register(appearance);
  return [
    {
      id: SETTINGS_PAGES.general,
      place: { kind: 'page', group: 'system' },
      order: GENERAL_ORDER,
      title: messages.ref('general'),
      icon: GENERAL_ICON,
    },
    {
      id: GENERAL_SECTION,
      place: { kind: 'section', page: SETTINGS_PAGES.general },
      order: OWN_SECTION_ORDER,
      title: messages.ref('general'),
      content: general.id,
      search: () => generalSearchItems(),
    },
    {
      id: SETTINGS_PAGES.appearance,
      place: { kind: 'page', group: 'system' },
      order: APPEARANCE_ORDER,
      title: messages.ref('appearance'),
      icon: APPEARANCE_ICON,
    },
    {
      id: APPEARANCE_SECTION,
      place: { kind: 'section', page: SETTINGS_PAGES.appearance },
      order: OWN_SECTION_ORDER,
      title: messages.ref('appearance'),
      content: appearance.id,
      search: () => appearanceSearchItems(ctx.config.get(appearanceConfig), links.appearance),
    },
    fontsSubpageOf(ctx, links.appearance),
    shortcutsTabOf(ctx, links.shortcuts),
    aboutTabOf(ctx, links),
    hostOverviewTabOf(ctx, links),
    pluginsTabOf(ctx, links.pluginMarket),
  ];
}
