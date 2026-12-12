import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { StoreApi } from 'zustand/vanilla';
import type { SettingsEntry } from '../settings-entry.ts';
import type { SettingsUiState } from './settings-ui-store.ts';
import {
  installPluginFromElsewhere,
  openPluginDetail,
  PLUGINS_TAB_ID,
} from './system-tabs/plugins-tab.ts';

/** 设置交给内核的入口（需求 0263）：开关设置面板、齿轮上的小点、从别处开到「插件」页签。 */
export function settingsEntryOf(
  runtime: Pick<WorkbenchRuntime, 'settings' | 'settingsTabs' | 'pluginMarket'>,
  ui: StoreApi<SettingsUiState>,
): SettingsEntry {
  const { settings, settingsTabs } = runtime;
  return {
    isOpen: () => settings.getState().isOpen,
    subscribe: (listener) => settings.subscribe(listener),
    toggle: (options) => {
      if (options?.isFromKeyboard === true && !settings.getState().isOpen) {
        ui.getState().expectSearch();
      }
      settings.toggle();
    },
    close: () => settings.close(),
    badge: () => settingsTabs.systemBadge(),
    subscribeBadge: (listener) => settingsTabs.subscribeBadges(listener),
    openPlugins: () => settings.open(PLUGINS_TAB_ID),
    openPluginDetail: (pluginId) => openPluginDetail(settings, pluginId),
    installPlugin: (pluginId) =>
      installPluginFromElsewhere({ market: runtime.pluginMarket(), settings }, pluginId),
  };
}
