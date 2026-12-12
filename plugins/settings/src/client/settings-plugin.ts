import {
  appearanceContract,
  avoidContract,
  clientConfigContract,
  notificationsContract,
  pluginMarketContract,
  settingsEntryContract,
  windowContract,
  type PagePluginContext,
  type SettingsDestination,
} from '@openatelier/sdk';
import { componentsContract, overlaysContract, shortcutsContract } from '@openatelier/ui';
import { settingsEntryOf } from './page/settings-entry-of.ts';
import { followPanelLayer } from './page/settings-panel-layer.tsx';
import type { SettingsFacades, SettingsRuntime } from './page/settings-runtime.ts';
import { SettingsUi } from './page/settings-ui.ts';
import { SettingsPage } from './registry/settings-page.ts';
import { SettingsTabRegistry, type SystemSettingsTab } from './registry/settings-tab-registry.ts';
import type { SystemSettingsLinks, SystemTabsContext } from './system-tabs.ts';

const PANEL_LAYER = 'panel';

/** 登记哪几个系统页签：正式的是「通用」「外观」「快捷键」「插件」四个，设置页框架的测试换成自己的。 */
export type SystemTabsSource = (
  ctx: SystemTabsContext,
  links: SystemSettingsLinks,
) => readonly SystemSettingsTab[];

/** 设置交给测试的接口（需求 0284 的 `ctx.testing`）：从别处打开到某个页签、某一处，跟别的插件经设置入口开一样走设置页。 */
export interface SettingsTestApi {
  open(tabId: string, destination?: SettingsDestination): Promise<void>;
}

/**
 * 起设置（需求 0269）：拿内核门面，建页签表和设置页，登记系统页签和它们的组件，提供设置入口，开着时挂进面板层（⌘F 由面板挂着时
 * 登记）。都同步、无条件地做：打包时在 Node 里用替身 ctx 跑一遍记登记，替身的门面不能调。插件停了，这些连同挂着的卡由加载器和服务
 * 中介跟着撤。
 */
export function startSettings(
  ctx: PagePluginContext,
  systemTabs: SystemTabsSource,
): SettingsRuntime {
  const facades: SettingsFacades = {
    components: ctx.services.use(componentsContract),
    notifications: ctx.services.use(notificationsContract),
    overlays: ctx.services.use(overlaysContract),
    avoid: ctx.services.use(avoidContract),
    window: ctx.services.use(windowContract),
    shortcuts: ctx.services.use(shortcutsContract),
  };
  const links: SystemSettingsLinks = {
    pluginMarket: ctx.services.use(pluginMarketContract),
    appearance: ctx.services.use(appearanceContract),
    shortcuts: facades.shortcuts,
  };
  const config = ctx.services.use(clientConfigContract);
  const logError = (message: string, error: unknown): void =>
    facades.notifications.reportError(message, error);
  const tabs = new SettingsTabRegistry(logError);
  const page = new SettingsPage({ tabs, components: facades.components, logError });
  const runtime: SettingsRuntime = { page, tabs, ui: new SettingsUi(), facades };
  for (const tab of systemTabs({ components: ctx.components, app: ctx.app, config }, links)) {
    tabs.register(tab);
  }
  ctx.services.provide(
    settingsEntryContract,
    settingsEntryOf({ page, tabs, ui: runtime.ui, market: links.pluginMarket }),
  );
  followPanelLayer(runtime, (render) => ctx.layers.mount(PANEL_LAYER, render));
  const testApi: SettingsTestApi = { open: (tabId, destination) => page.open(tabId, destination) };
  ctx.testing?.expose(testApi);
  return runtime;
}
