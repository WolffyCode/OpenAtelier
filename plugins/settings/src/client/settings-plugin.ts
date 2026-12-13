import {
  appearanceContract,
  avoidContract,
  clientConfigContract,
  notificationsContract,
  pluginMarketContract,
  settingsEntryContract,
  windowContract,
  type PagePluginContext,
} from '@openatelier/sdk';
import { componentsContract, overlaysContract, shortcutsContract } from '@openatelier/ui';
import { settingsEntryOf } from './page/settings-entry-of.ts';
import { followPanelLayer } from './page/settings-panel-layer.tsx';
import type { SettingsFacades, SettingsRuntime } from './page/settings-runtime.ts';
import { SettingsUi } from './page/settings-ui.ts';
import { SettingsPage, type SettingsHost } from './registry/settings-page.ts';
import type { OwnSettingsEntry } from './registry/settings-definitions.ts';
import { SettingsRegistry } from './registry/settings-registry.ts';
import { messages as frameMessages } from './page/messages.ts';
import type { SystemSettingsLinks, SystemTabsContext } from './system-tabs.ts';

const PANEL_LAYER = 'panel';

/** 登记设置自己的哪几页、几节：正式的是「通用」「外观」「快捷键」「界面插件」，设置框架的测试换成自己的。 */
export type SystemTabsSource = (
  ctx: SystemTabsContext,
  links: SystemSettingsLinks,
) => readonly OwnSettingsEntry[];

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
  const { pluginMarket } = links;
  const registry = new SettingsRegistry({
    owner: { id: ctx.self.id, name: frameMessages.ref('settings') },
    source: pluginMarket,
    logError,
  });
  const host: SettingsHost = {
    current: () => pluginMarket.view().hostId,
    subscribe: (listener: () => void) => pluginMarket.subscribe(listener),
  };
  const page = new SettingsPage({ registry, components: facades.components, host, logError });
  const runtime: SettingsRuntime = { page, registry, host, ui: new SettingsUi(), facades };
  for (const entry of systemTabs({ components: ctx.components, app: ctx.app, config }, links)) {
    registry.register(entry);
  }
  ctx.services.provide(
    settingsEntryContract,
    settingsEntryOf({ page, registry, ui: runtime.ui, market: pluginMarket }),
  );
  followPanelLayer(runtime, (render) => ctx.layers.mount(PANEL_LAYER, render));
  return runtime;
}
