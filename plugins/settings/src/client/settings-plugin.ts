import {
  appearanceContract,
  avoidContract,
  clientAppUpdateContract,
  clientConfigContract,
  hostsContract,
  notificationsContract,
  pluginMarketContract,
  settingsEntryContract,
  windowContract,
  createChangeNotifier,
  type HostId,
  type HostsApi,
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

/**
 * 主机组对着哪台（需求 0270、0303）：左栏下拉选的那台，没选、选的那台撤掉了是本机。连着时 `current` 是它的 id，没连过、断了都是
 * `null`。插件表门面的 hostId 断了以后还在，判不出断线，所以问主机门面。选了哪台只在这个窗口里记着（D3：只有一台，不存盘）。
 */
function hostSelectionOf(hosts: HostsApi): SettingsHost {
  const changes = createChangeNotifier();
  let chosen: HostId | null = null;
  const selected = (): HostId | null =>
    chosen !== null && hosts.hostIds().includes(chosen) ? chosen : hosts.localId();
  return {
    selected,
    current: () => {
      const hostId = selected();
      return hostId !== null && hosts.state(hostId) === 'online' ? hostId : null;
    },
    name: () => {
      const hostId = selected();
      return hostId === null ? null : (hosts.overview(hostId)?.name ?? null);
    },
    state: () => {
      const hostId = selected();
      return hostId === null ? undefined : hosts.state(hostId);
    },
    choices: () =>
      hosts.hostIds().map((hostId) => ({
        hostId,
        name: hosts.overview(hostId)?.name ?? null,
        state: hosts.state(hostId),
        isLocal: hostId === hosts.localId(),
      })),
    select: (hostId) => {
      if (!hosts.hostIds().includes(hostId) || hostId === selected()) {
        return;
      }
      chosen = hostId;
      changes.notify();
    },
    // 有人订才订主机门面：打包时 apply 在替身 ctx 里跑，那时不能订（需求 0300 的坑）
    subscribe: (listener) => {
      const stopHosts = hosts.subscribe(listener);
      const stopOwn = changes.subscribe(listener);
      return () => {
        stopHosts();
        stopOwn();
      };
    },
  };
}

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
    pluginMarket: ctx.services.use(pluginMarketContract),
  };
  const links: SystemSettingsLinks = {
    pluginMarket: facades.pluginMarket,
    appearance: ctx.services.use(appearanceContract),
    shortcuts: facades.shortcuts,
    appUpdate: ctx.services.use(clientAppUpdateContract),
    // 设置页在下面才建；只在点了以后才调
    back: () => {
      page.back();
    },
    hosts: ctx.services.use(hostsContract),
    open: (id, destination) => page.open(id, destination),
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
  const host = hostSelectionOf(links.hosts);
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
