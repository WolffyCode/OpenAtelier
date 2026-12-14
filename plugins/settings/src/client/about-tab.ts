import {
  defineComponent,
  formatLocalizedMessage,
  type AppUpdateApi,
  type HostsApi,
  type PagePluginContext,
} from '@openatelier/sdk';
import { updateMessages, webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import {
  ABOUT_CONFIRM_KIND,
  aboutBadgeSourceOf,
  aboutSearchItems,
  createAboutConfirmModel,
  createAboutModel,
  createInstallTracker,
} from './models/about.ts';
import { isNeverDirty } from './never-dirty.ts';
import { SETTINGS_PAGES, type OwnSettingsEntry } from './registry/settings-definitions.ts';
import { AboutConfirmView, AboutView } from './views/about-view.tsx';

// 系统组里排在快捷键后面（通用 10、外观 20、快捷键 30）
const ABOUT_ORDER = 40;
const ABOUT_ICON = 'info';
const CONFIRM_ICON = 'download';
const CONFIRM_TITLES = {
  install: 'updateConfirmInstallTitle',
  swapBack: 'updateConfirmSwapBackTitle',
} as const;

/**
 * 「系统 › 关于」（需求 0288）：软件的版本和软件更新，确认那一步往下开一层。状态和动作都经内核的软件更新门面；`back` 是设置
 * 自己的「回上一层」，确认那一层取消、被拒、那一版不再可装时用。
 */
export function aboutTabOf(
  ctx: Pick<PagePluginContext, 'components' | 'app'>,
  links: { readonly appUpdate: AppUpdateApi; readonly hosts: HostsApi; readonly back: () => void },
): OwnSettingsEntry {
  const { version, pluginApi } = ctx.app;
  const install = createInstallTracker();
  const about = defineComponent({
    model: createAboutModel({
      app: { version, api: pluginApi.level },
      appUpdate: links.appUpdate,
      hosts: links.hosts,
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
      // 目录条「系统 › 关于 › 重启并安装 x」，退回是「回到 x」（设置稿第 4.5 节）
      title: (state) =>
        formatLocalizedMessage(updateMessages.ref(CONFIRM_TITLES[state.target.kind]), {
          version: state.target.version,
        }),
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
    badge: aboutBadgeSourceOf(links.appUpdate),
  };
}
