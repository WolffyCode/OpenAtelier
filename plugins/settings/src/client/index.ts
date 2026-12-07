import {
  appearanceConfig,
  defineComponent,
  defineSettingsTab,
  keyboardSettingsOf,
  type Context,
  type KeyboardPlatform,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { appearanceModel } from './models/appearance.ts';
import { appearanceSearchItems } from './models/appearance-search.ts';
import { createGeneralModel, GENERAL_ROWS } from './models/general.ts';
import {
  createShortcutGroupModel,
  SHORTCUT_GROUP_KIND,
  shortcutOwnersModel,
  shortcutSearchItems,
} from './models/shortcuts.ts';
import { AppearanceView } from './views/appearance-view.tsx';
import { GeneralView } from './views/general-view.tsx';
import { ShortcutGroupView, ShortcutOwnersView } from './views/shortcut-views.tsx';

/** 插件 id。它登记的设置页签归「系统」，别的插件登记的归「组件」（需求 0048）。 */
export const name = 'openatelier.settings';

/** 要等组件、设置页签的登记表、快捷键清单、配置、主题和外观就绪。 */
export const inject = ['components', 'settingsTabs', 'shortcuts', 'config', 'themes', 'appearance'];

/** 只有入口知道的事，装插件时给。 */
export interface SettingsPluginConfig {
  readonly appVersion: string;
  /** 这块键盘按哪个系统认，改快捷键改的也是这个系统的那张表。 */
  readonly keyboardPlatform: KeyboardPlatform;
}

const GENERAL_ICON = 'sliders-horizontal';
const APPEARANCE_ICON = 'palette';
const SHORTCUTS_ICON = 'keyboard';
const isNeverDirty = (): boolean => false;

const appearance = defineComponent({
  model: appearanceModel,
  views: { web: webView(AppearanceView) },
  tab: {
    title: () => messages.ref('appearance'),
    icon: () => APPEARANCE_ICON,
    isDirty: isNeverDirty,
  },
});

const shortcutOwners = defineComponent({
  model: shortcutOwnersModel,
  views: { web: webView(ShortcutOwnersView) },
  tab: {
    title: () => messages.ref('shortcuts'),
    icon: () => SHORTCUTS_ICON,
    isDirty: isNeverDirty,
  },
  // 一处的表至少要宽表那一档，撑满时更宽（需求 0081）
  opens: { [SHORTCUT_GROUP_KIND]: { target: 'next', width: 'wide' } },
});

/** 登记系统的三个设置页签：「通用」「外观」「快捷键」，按这个先后；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context, config: SettingsPluginConfig): void {
  const general = defineComponent({
    model: createGeneralModel(config.appVersion),
    views: { web: webView(GeneralView) },
    tab: { title: () => messages.ref('general'), icon: () => GENERAL_ICON, isDirty: isNeverDirty },
  });
  // 改键在一处的表里展开，要知道键盘按哪个系统认（需求 0081）
  const shortcutGroup = defineComponent({
    model: createShortcutGroupModel(config.keyboardPlatform),
    views: { web: webView(ShortcutGroupView) },
    tab: {
      title: (state) => state.group?.title ?? state.owner,
      icon: () => SHORTCUTS_ICON,
      isDirty: isNeverDirty,
    },
    accepts: [SHORTCUT_GROUP_KIND],
  });
  ctx.components.register(general);
  ctx.components.register(appearance);
  ctx.components.register(shortcutOwners);
  ctx.components.register(shortcutGroup);
  ctx.settingsTabs.register(
    defineSettingsTab({
      id: 'openatelier.settings/general-tab',
      title: messages.ref('general'),
      icon: GENERAL_ICON,
      color: 'teal',
      columns: [{ width: 'form', components: [general.id] }],
      search: () => [
        { title: messages.ref('language'), path: [], hints: { row: GENERAL_ROWS.language } },
        { title: messages.ref('startup'), path: [], hints: { row: GENERAL_ROWS.startup } },
        { title: messages.ref('version'), path: [], hints: { row: GENERAL_ROWS.version } },
        { title: messages.ref('license'), path: [], hints: { row: GENERAL_ROWS.license } },
      ],
    }),
  );
  ctx.settingsTabs.register(
    defineSettingsTab({
      id: 'openatelier.settings/appearance-tab',
      title: messages.ref('appearance'),
      icon: APPEARANCE_ICON,
      color: 'purple',
      columns: [{ width: 'form', components: [appearance.id] }],
      search: () => appearanceSearchItems(ctx.config.get(appearanceConfig), ctx.themes),
    }),
  );
  ctx.settingsTabs.register(
    defineSettingsTab({
      id: 'openatelier.settings/shortcuts-tab',
      title: messages.ref('shortcuts'),
      icon: SHORTCUTS_ICON,
      color: 'blue',
      // 一打开只有速查，点一处再往右开它的表（需求 0081）
      columns: [{ width: 'list', components: [shortcutOwners.id] }],
      search: () =>
        shortcutSearchItems(
          ctx.shortcuts.list(),
          keyboardSettingsOf(ctx.config, config.keyboardPlatform),
        ),
    }),
  );
}
