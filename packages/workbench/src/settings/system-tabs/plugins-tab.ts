import type { SettingsTabBadgeSource, SystemSettingsTab } from '@openatelier/client-core';
import { defineComponent, defineSettingsTab, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { badgeOf } from './models/plugin-notices.ts';
import {
  PLUGIN_DETAIL_KIND,
  PLUGIN_LOG_KIND,
  PLUGIN_STEP_KIND,
  pluginDetailModel,
  pluginLogModel,
  pluginSearchItems,
  pluginsListModel,
  pluginStepModel,
} from './models/plugins.ts';
import { isNeverDirty } from './never-dirty.ts';
import { PluginDetailView } from './views/plugin-detail-view.tsx';
import { PluginLogView } from './views/plugin-log-view.tsx';
import { PluginStepView } from './views/plugin-step-view.tsx';
import { PluginsListView } from './views/plugins-list-view.tsx';
import { pluginMessages } from './plugin-messages.ts';

export { pluginDetailStep } from './models/plugins.ts';

/** 「插件」页签的 id：从外面打开到这个页签用（需求 0235）。 */
export const PLUGINS_TAB_ID = 'openatelier.settings/plugins-tab';
// 系统页签里排第四（需求 0235）
const PLUGINS_TAB_ORDER = 40;
const PLUGINS_ICON = 'puzzle';
const STEP_ICON = 'download';
const LOG_ICON = 'file-text';

// 往右开：详情、步骤卡、日志
const OPENS = {
  [PLUGIN_DETAIL_KIND]: { target: 'next', width: 'wide' },
  [PLUGIN_STEP_KIND]: { target: 'next', width: 'wide' },
  [PLUGIN_LOG_KIND]: { target: 'next', width: 'wide' },
} as const;

const pluginsList = defineComponent({
  model: pluginsListModel,
  views: { web: webView(PluginsListView) },
  tab: {
    title: () => messages.ref('plugins'),
    icon: () => PLUGINS_ICON,
    isDirty: isNeverDirty,
  },
  opens: OPENS,
});

const pluginDetail = defineComponent({
  model: pluginDetailModel,
  views: { web: webView(PluginDetailView) },
  tab: {
    title: (state) =>
      state.market.list?.plugins.find((plugin) => plugin.id === state.id)?.name ?? state.id,
    icon: () => PLUGINS_ICON,
    isDirty: isNeverDirty,
  },
  accepts: [PLUGIN_DETAIL_KIND],
  opens: OPENS,
});

const pluginStep = defineComponent({
  model: pluginStepModel,
  views: { web: webView(PluginStepView) },
  tab: {
    title: (state) => pluginMessages.ref(`flow:${state.tracking.flow}`),
    icon: () => STEP_ICON,
    isDirty: isNeverDirty,
  },
  accepts: [PLUGIN_STEP_KIND],
  opens: OPENS,
});

const pluginLog = defineComponent({
  model: pluginLogModel,
  views: { web: webView(PluginLogView) },
  tab: {
    title: () => pluginMessages.ref('actionLogs'),
    icon: () => LOG_ICON,
    isDirty: isNeverDirty,
  },
  accepts: [PLUGIN_LOG_KIND],
});

// 左栏「插件」后面的角标（需求 0235 的信号源）：有新版本的个数，出问题时换成红点；没有插件市场（只测页面的）就不画
function badgeSourceOf(ctx: Context): SettingsTabBadgeSource {
  return {
    get: () => badgeOf(ctx.get('pluginMarket')?.current().list),
    subscribe: (listener) => ctx.get('pluginMarket')?.subscribe(listener) ?? (() => undefined),
  };
}

/**
 * 「插件」页签（需求 0257）：已安装和插件市场两页、详情、步骤卡、日志，数据和操作都经本机 host 的插件市场
 * （`ctx.pluginMarket`）。单独一个文件：设置换皮时只换视图（需求 0235）。
 */
export function pluginsTabOf(ctx: Context): SystemSettingsTab {
  for (const component of [pluginsList, pluginDetail, pluginStep, pluginLog]) {
    ctx.components.register(component);
  }
  const definition = defineSettingsTab({
    id: PLUGINS_TAB_ID,
    title: messages.ref('plugins'),
    icon: PLUGINS_ICON,
    color: 'orange',
    columns: [{ width: 'wide', components: [pluginsList.id] }],
    search: () =>
      pluginSearchItems(
        ctx.get('pluginMarket')?.current() ?? { hostId: null, list: undefined, cards: [] },
      ),
  });
  return { definition, order: PLUGINS_TAB_ORDER, badge: badgeSourceOf(ctx) };
}
