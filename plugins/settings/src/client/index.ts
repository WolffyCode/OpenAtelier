import {
  defineComponent,
  defineSettingsTab,
  SHELL_SHORTCUT_OWNER,
  type Context,
  type KeyboardSettings,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import { createGeneralModel, GENERAL_ROWS } from './models/general.ts';
import {
  SHORTCUT_GROUP_KIND,
  shortcutGroupModel,
  shortcutOwnersModel,
  shortcutSearchItems,
} from './models/shortcuts.ts';
import { GeneralView } from './views/general-view.tsx';
import { ShortcutGroupView, ShortcutOwnersView } from './views/shortcut-views.tsx';

/** 插件 id。它登记的设置页签归「系统」，别的插件登记的归「组件」（需求 0048）。 */
export const name = 'openatelier.settings';

/** 要等组件、设置页签的登记表和快捷键清单就绪。 */
export const inject = ['components', 'settingsTabs', 'shortcuts'];

/** 只有入口知道的事，装插件时给。 */
export interface SettingsPluginConfig {
  readonly appVersion: string;
  /** 按哪个系统写键、用户改过的键，跟交给工作台的是同一份。 */
  readonly keyboard: KeyboardSettings;
}

const GENERAL_ICON = 'sliders-horizontal';
const SHORTCUTS_ICON = 'keyboard';
const isNeverDirty = (): boolean => false;

const shortcutOwners = defineComponent({
  model: shortcutOwnersModel,
  views: { web: webView(ShortcutOwnersView) },
  tab: {
    title: () => messages.ref('shortcuts'),
    icon: () => SHORTCUTS_ICON,
    isDirty: isNeverDirty,
  },
  opens: { [SHORTCUT_GROUP_KIND]: { target: 'next', width: 'form' } },
});

const shortcutGroup = defineComponent({
  model: shortcutGroupModel,
  views: { web: webView(ShortcutGroupView) },
  tab: {
    title: (state) => state.group?.title ?? state.owner,
    icon: () => SHORTCUTS_ICON,
    isDirty: isNeverDirty,
  },
  accepts: [SHORTCUT_GROUP_KIND],
});

/** 登记系统的两个设置页签：「通用」「快捷键」；插件卸掉时登记自动撤掉。 */
export function apply(ctx: Context, config: SettingsPluginConfig): void {
  const general = defineComponent({
    model: createGeneralModel(config.appVersion),
    views: { web: webView(GeneralView) },
    tab: { title: () => messages.ref('general'), icon: () => GENERAL_ICON, isDirty: isNeverDirty },
  });
  ctx.components.register(general);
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
        { title: messages.ref('version'), path: [], hints: { row: GENERAL_ROWS.version } },
        { title: messages.ref('license'), path: [], hints: { row: GENERAL_ROWS.license } },
      ],
    }),
  );
  ctx.settingsTabs.register(
    defineSettingsTab({
      id: 'openatelier.settings/shortcuts-tab',
      title: messages.ref('shortcuts'),
      icon: SHORTCUTS_ICON,
      color: 'blue',
      columns: [{ width: 'list', components: [shortcutOwners.id] }],
      initialPath: () => [{ kind: SHORTCUT_GROUP_KIND, target: { owner: SHELL_SHORTCUT_OWNER } }],
      search: () => shortcutSearchItems(ctx.shortcuts.list(), config.keyboard),
    }),
  );
}
