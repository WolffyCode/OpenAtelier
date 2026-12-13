import { defineComponent, type AppUpdateApi, type PagePluginContext } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import {
  ABOUT_CONFIRM_KIND,
  aboutSearchItems,
  createAboutConfirmModel,
  createAboutModel,
  createInstallTracker,
} from './models/about.ts';
import { isNeverDirty } from './never-dirty.ts';
import {
  SETTINGS_PAGES,
  type OwnSettingsEntry,
  type SettingsBadgeSource,
} from './registry/settings-definitions.ts';
import { AboutConfirmView, AboutView } from './views/about-view.tsx';

// 系统组里排在快捷键后面（通用 10、外观 20、快捷键 30）
const ABOUT_ORDER = 40;
const ABOUT_ICON = 'info';
const CONFIRM_ICON = 'download';

// 左栏「关于」后面的点：软件更新该提醒时，蓝是有新版本、黄是要看一眼；不提醒时没有
function badgeSourceOf(appUpdate: AppUpdateApi): SettingsBadgeSource {
  return {
    get: () => {
      const { signal } = appUpdate.view();
      return signal === 'none' ? null : { kind: 'dot', tone: signal };
    },
    subscribe: (listener) => appUpdate.subscribe(listener),
  };
}

/**
 * 「系统 › 关于」（需求 0288）：软件的版本和软件更新，确认那一步往下开一层。状态和动作都经内核的软件更新门面；`back` 是设置
 * 自己的「回上一层」，确认那一层取消、被拒、那一版不再可装时用。
 */
export function aboutTabOf(
  ctx: Pick<PagePluginContext, 'components' | 'app'>,
  links: { readonly appUpdate: AppUpdateApi; readonly back: () => void },
): OwnSettingsEntry {
  const { version, pluginApi } = ctx.app;
  const install = createInstallTracker();
  const about = defineComponent({
    model: createAboutModel({
      app: { version, api: pluginApi.level },
      appUpdate: links.appUpdate,
      install,
    }),
    views: { web: webView(AboutView) },
    tab: { title: () => messages.ref('about'), icon: () => ABOUT_ICON, isDirty: isNeverDirty },
    opens: { [ABOUT_CONFIRM_KIND]: { target: 'next' } },
  });
  const confirm = defineComponent({
    model: createAboutConfirmModel({ appUpdate: links.appUpdate, install, back: links.back }),
    views: { web: webView(AboutConfirmView) },
    tab: {
      title: (state) => state.target.version,
      icon: () => CONFIRM_ICON,
      isDirty: isNeverDirty,
    },
    accepts: [ABOUT_CONFIRM_KIND],
  });
  ctx.components.register(about);
  ctx.components.register(confirm);
  return {
    id: SETTINGS_PAGES.about,
    place: { kind: 'page', group: 'system' },
    order: ABOUT_ORDER,
    title: messages.ref('about'),
    icon: ABOUT_ICON,
    content: about.id,
    search: () => aboutSearchItems(version),
    badge: badgeSourceOf(links.appUpdate),
  };
}
