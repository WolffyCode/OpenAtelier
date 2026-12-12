import type { WorkbenchRuntime } from '@openatelier/client-core';
import { pluginMarketContract, type SettingsEntryApi } from '@openatelier/sdk';
import type { StoreApi } from 'zustand/vanilla';
import type { SettingsUiState } from './settings-ui-store.ts';
import {
  installPluginFromElsewhere,
  openPluginDetail,
  PLUGINS_TAB_ID,
} from './system-tabs/plugins-tab.ts';

/** 设置交给内核的入口（需求 0263）：开关设置面板、齿轮上的小点、从别处开到「插件」页签。 */
export function settingsEntryOf(
  runtime: Pick<WorkbenchRuntime, 'settings' | 'settingsTabs' | 'shellServices'>,
  ui: StoreApi<SettingsUiState>,
): SettingsEntryApi {
  const { settings, settingsTabs } = runtime;
  return {
    isOpen: () => settings.getState().isOpen,
    // 设置页的任何变化（切页签、开一张卡）都会通知，入口只答应「开没开变了」：记着上一次的，变了才转
    subscribe: (listener) => {
      let wasOpen = settings.getState().isOpen;
      return settings.subscribe(() => {
        const { isOpen } = settings.getState();
        if (isOpen !== wasOpen) {
          wasOpen = isOpen;
          listener();
        }
      });
    },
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
      installPluginFromElsewhere(
        { market: runtime.shellServices.kernelFacade(pluginMarketContract), settings },
        pluginId,
      ),
    reportAnchor: (box) => ui.getState().reportAnchor(box),
  };
}
