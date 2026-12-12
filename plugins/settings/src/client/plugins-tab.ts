import {
  defineComponent,
  defineSettingsTab,
  type PagePluginContext,
  type PluginMarketApi,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { badgeOf } from './models/plugin-notices.ts';
import {
  PLUGIN_DETAIL_KIND,
  PLUGIN_LOG_KIND,
  PLUGIN_STEP_KIND,
  pluginDetailModelOf,
  pluginDetailStep,
  pluginLogModelOf,
  pluginSearchItems,
  pluginsListModelOf,
  pluginStepModelOf,
  sendFlow,
  stepCardStep,
} from './models/plugins.ts';
import { isNeverDirty } from './never-dirty.ts';
import { PluginDetailView } from './views/plugin-detail-view.tsx';
import { PluginLogView } from './views/plugin-log-view.tsx';
import { PluginStepView } from './views/plugin-step-view.tsx';
import { PluginsListView } from './views/plugins-list-view.tsx';
import { pluginMessages } from './plugin-messages.ts';
import type { SettingsPage } from './registry/settings-page.ts';
import type {
  SettingsTabBadgeSource,
  SystemSettingsTab,
} from './registry/settings-tab-registry.ts';

/** 「插件」页签的 id：从外面打开到这个页签用（需求 0235）。 */
export const PLUGINS_TAB_ID = 'openatelier.settings/plugins-tab';
// 系统页签里排第四（需求 0235）
const PLUGINS_TAB_ORDER = 40;
const PLUGINS_ICON = 'puzzle';
const STEP_ICON = 'download';
const LOG_ICON = 'file';

// 往右开：详情、步骤卡、日志
const OPENS = {
  [PLUGIN_DETAIL_KIND]: { target: 'next', width: 'wide' },
  [PLUGIN_STEP_KIND]: { target: 'next', width: 'wide' },
  [PLUGIN_LOG_KIND]: { target: 'next', width: 'wide' },
} as const;

/** 从别处（画布上的占位）打开到这个插件在「插件」页签里的详情（需求 0260）。 */
export function openPluginDetail(
  settings: Pick<SettingsPage, 'open'>,
  pluginId: string,
): Promise<void> {
  return settings.open(PLUGINS_TAB_ID, { path: [pluginDetailStep(pluginId)] });
}

/**
 * 从别处装这个插件（需求 0260，画布上「需要插件」的「安装」）：在你点的那一下发「装」，再打开到它的详情和装的那一步。确认卡在
 * 设置里亲手点，画布上不出确认卡（设计第 10.4 节）。
 * @throws {@link RemoteError}：没有插件市场、还没连上本机的后台（`UNAVAILABLE`）；host 回的错
 */
export async function installPluginFromElsewhere(
  parts: { readonly market: PluginMarketApi; readonly settings: Pick<SettingsPage, 'open'> },
  pluginId: string,
): Promise<void> {
  const retry = { action: 'install', ids: [pluginId] } as const;
  const { operationId } = await sendFlow(parts.market, retry);
  const installing = stepCardStep('market', retry, operationId);
  await parts.settings.open(PLUGINS_TAB_ID, { path: [pluginDetailStep(pluginId), installing] });
}

// 左栏「插件」后面的角标（需求 0235 的信号源）：有新版本的个数，出问题时换成红点；还没连上（只测页面的）就不画
function badgeSourceOf(pluginMarket: PluginMarketApi): SettingsTabBadgeSource {
  return {
    get: () => badgeOf(pluginMarket.view().list),
    subscribe: (listener) => pluginMarket.subscribe(listener),
  };
}

/**
 * 「插件」页签（需求 0257）：已安装和插件市场两页、详情、步骤卡、日志，数据和操作都经内核的插件表门面（需求 0283，装的时候
 * 交进来）。单独一个文件：设置换皮时只换视图（需求 0235）。
 */
export function pluginsTabOf(
  ctx: Pick<PagePluginContext, 'components'>,
  pluginMarket: PluginMarketApi,
): SystemSettingsTab {
  const pluginsList = defineComponent({
    model: pluginsListModelOf(pluginMarket),
    views: { web: webView(PluginsListView) },
    tab: {
      title: () => messages.ref('plugins'),
      icon: () => PLUGINS_ICON,
      isDirty: isNeverDirty,
    },
    opens: OPENS,
  });

  const pluginDetail = defineComponent({
    model: pluginDetailModelOf(pluginMarket),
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
    model: pluginStepModelOf(pluginMarket),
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
    model: pluginLogModelOf(pluginMarket),
    views: { web: webView(PluginLogView) },
    tab: {
      title: () => pluginMessages.ref('actionLogs'),
      icon: () => LOG_ICON,
      isDirty: isNeverDirty,
    },
    accepts: [PLUGIN_LOG_KIND],
  });
  for (const component of [pluginsList, pluginDetail, pluginStep, pluginLog]) {
    ctx.components.register(component);
  }
  const definition = defineSettingsTab({
    id: PLUGINS_TAB_ID,
    title: messages.ref('plugins'),
    icon: PLUGINS_ICON,
    color: 'orange',
    columns: [{ width: 'wide', components: [pluginsList.id] }],
    search: () => pluginSearchItems(pluginMarket.view()),
  });
  return { definition, order: PLUGINS_TAB_ORDER, badge: badgeSourceOf(pluginMarket) };
}
