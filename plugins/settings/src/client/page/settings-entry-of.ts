import type { PluginMarketApi, SettingsEntryApi } from '@openatelier/sdk';
import { installPluginFromElsewhere, openPluginDetail, PLUGINS_TAB_ID } from '../plugins-tab.ts';
import type { SettingsPage } from '../registry/settings-page.ts';
import type { SettingsTabRegistry } from '../registry/settings-tab-registry.ts';
import type { SettingsUi } from './settings-ui.ts';

/** 设置交给内核的入口（需求 0263、0269）：开关设置面板、齿轮上的小点、从别处开到「插件」页签、齿轮在哪。 */
export function settingsEntryOf(parts: {
  readonly page: SettingsPage;
  readonly tabs: SettingsTabRegistry;
  readonly ui: SettingsUi;
  readonly market: PluginMarketApi;
}): SettingsEntryApi {
  const { page, tabs, ui, market } = parts;
  return {
    isOpen: () => page.getState().isOpen,
    // 设置页的任何变化（切页签、开一张卡）都会通知，入口只答应「开没开变了」：记着上一次的，变了才转
    subscribe: (listener) => {
      let wasOpen = page.getState().isOpen;
      return page.subscribe(() => {
        const { isOpen } = page.getState();
        if (isOpen !== wasOpen) {
          wasOpen = isOpen;
          listener();
        }
      });
    },
    toggle: (options) => {
      if (options?.isFromKeyboard === true && !page.getState().isOpen) {
        ui.expectSearch();
      }
      page.toggle();
    },
    close: () => page.close(),
    badge: () => tabs.systemBadge(),
    subscribeBadge: (listener) => tabs.subscribeBadges(listener),
    open: (destination) => {
      if (destination.to === 'plugins') {
        return page.open(PLUGINS_TAB_ID);
      }
      return destination.install === true
        ? installPluginFromElsewhere({ market, settings: page }, destination.pluginId)
        : openPluginDetail(page, destination.pluginId);
    },
    reportAnchor: (box) => ui.reportAnchor(box),
  };
}
