import { defineComponent, type PagePluginContext } from '@openatelier/sdk';
import { openPluginDetail } from './plugins-tab.ts';
import type { SystemSettingsLinks } from './system-tabs.ts';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { createHostOverviewModel, hostOverviewSearchItems } from './models/host-overview.ts';
import { isNeverDirty } from './never-dirty.ts';
import { SETTINGS_PAGES, type OwnSettingsEntry } from './registry/settings-definitions.ts';
import { HostOverviewView } from './views/host-overview-view.tsx';

// 主机组里排在「界面插件」（20）前面
const HOST_OVERVIEW_ORDER = 10;
const HOST_OVERVIEW_ICON = 'server';

/** 「主机 › 概览」（需求 0288）：本机连不上时设置的框架画占位，不挂这一页。 */
export function hostOverviewTabOf(
  ctx: Pick<PagePluginContext, 'components' | 'app'>,
  links: Pick<SystemSettingsLinks, 'hosts' | 'pluginMarket' | 'open'>,
): OwnSettingsEntry {
  const overview = defineComponent({
    model: createHostOverviewModel({
      hosts: links.hosts,
      pluginMarket: links.pluginMarket,
      appVersion: ctx.app.version,
      openAbout: () => links.open(SETTINGS_PAGES.about),
      openPluginDetail: (pluginId) => openPluginDetail(links, pluginId),
    }),
    views: { web: webView(HostOverviewView) },
    tab: {
      title: () => messages.ref('hostOverview'),
      icon: () => HOST_OVERVIEW_ICON,
      isDirty: isNeverDirty,
    },
  });
  ctx.components.register(overview);
  return {
    id: SETTINGS_PAGES.hostOverview,
    place: { kind: 'page', group: 'host' },
    order: HOST_OVERVIEW_ORDER,
    title: messages.ref('hostOverview'),
    icon: HOST_OVERVIEW_ICON,
    content: overview.id,
    search: () => hostOverviewSearchItems(links.hosts),
  };
}
