import type {
  PluginMarketService,
  SettingsTabBadgeSource,
  SystemSettingsTab,
} from '@openatelier/client-core';
import { RemoteError } from '@openatelier/protocol';
import {
  defineComponent,
  defineSettingsTab,
  type Context,
  type SettingsService,
} from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { badgeOf } from './models/plugin-notices.ts';
import {
  PLUGIN_DETAIL_KIND,
  PLUGIN_LOG_KIND,
  PLUGIN_STEP_KIND,
  pluginDetailModel,
  pluginDetailStep,
  pluginLogModel,
  pluginSearchItems,
  pluginsListModel,
  pluginStepModel,
  stepCardStep,
} from './models/plugins.ts';
import { isNeverDirty } from './never-dirty.ts';
import { PluginDetailView } from './views/plugin-detail-view.tsx';
import { PluginLogView } from './views/plugin-log-view.tsx';
import { PluginStepView } from './views/plugin-step-view.tsx';
import { PluginsListView } from './views/plugins-list-view.tsx';
import { pluginMessages } from './plugin-messages.ts';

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

/** 从别处（画布上的占位）打开到这个插件在「插件」页签里的详情（需求 0260）。 */
export function openPluginDetail(settings: SettingsService, pluginId: string): Promise<void> {
  return settings.open(PLUGINS_TAB_ID, { path: [pluginDetailStep(pluginId)] });
}

/**
 * 从别处装这个插件（需求 0260，画布上「需要插件」的「安装」）：在你点的那一下发「装」，再打开到它的详情和装的那一步。确认卡在
 * 设置里亲手点，画布上不出确认卡（设计第 10.4 节）。
 * @throws {@link RemoteError}：没有插件市场、还没连上本机的后台（`UNAVAILABLE`）；host 回的错
 */
export async function installPluginFromElsewhere(
  parts: { readonly market: PluginMarketService | undefined; readonly settings: SettingsService },
  pluginId: string,
): Promise<void> {
  const hostId = parts.market?.current().hostId ?? null;
  if (parts.market === undefined || hostId === null) {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台，装不了插件' });
  }
  const ids = [pluginId];
  const { operationId } = await parts.market.call('install', { hostId, ids });
  const installing = stepCardStep('market', { action: 'install', ids }, operationId);
  await parts.settings.open(PLUGINS_TAB_ID, { path: [pluginDetailStep(pluginId), installing] });
}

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
