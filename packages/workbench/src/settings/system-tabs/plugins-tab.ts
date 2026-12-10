import type { SystemSettingsTab } from '@openatelier/client-core';
import { defineComponent, defineSettingsTab, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { isNeverDirty } from './never-dirty.ts';
import {
  PLUGIN_DETAIL_KIND,
  pluginDetailModel,
  pluginDetailStep,
  pluginSearchItems,
  pluginsListModel,
} from './models/plugins.ts';
import { PluginDetailView } from './views/plugin-detail-view.tsx';
import { PluginsListView } from './views/plugins-view.tsx';

// 从外面打开到某个插件的详情经这个文件拿：骨架合回时只换这一个文件（需求 0235）
export { pluginDetailStep };

/** 「插件」页签的 id：从外面打开到这个页签用（需求 0235）。 */
export const PLUGINS_TAB_ID = 'openatelier.settings/plugins-tab';
// 系统页签里排第四（需求 0235）
const PLUGINS_TAB_ORDER = 40;
const PLUGINS_ICON = 'puzzle';

const pluginsList = defineComponent({
  model: pluginsListModel,
  views: { web: webView(PluginsListView) },
  tab: {
    title: () => messages.ref('pluginsInstalled'),
    icon: () => PLUGINS_ICON,
    isDirty: isNeverDirty,
  },
  // 点一个插件，在右边开它的详情
  opens: { [PLUGIN_DETAIL_KIND]: { target: 'next', width: 'detail' } },
});

const pluginDetail = defineComponent({
  model: pluginDetailModel,
  views: { web: webView(PluginDetailView) },
  tab: {
    title: (state) => state.detail?.name ?? state.id,
    icon: () => PLUGINS_ICON,
    isDirty: isNeverDirty,
  },
  accepts: [PLUGIN_DETAIL_KIND],
});

/**
 * 「插件」页签：已安装的列表和每个插件的详情，每个插件都能在设置里搜到（需求 0111）。单独一个文件：插件机制的骨架合回时，
 * 只换这个页签的内容（需求 0235）。登记好列表和详情两个组件，返回要交给系统页签登记口的页签。
 */
export function pluginsTabOf(ctx: Context): SystemSettingsTab {
  ctx.components.register(pluginsList);
  ctx.components.register(pluginDetail);
  const definition = defineSettingsTab({
    id: PLUGINS_TAB_ID,
    title: messages.ref('plugins'),
    icon: PLUGINS_ICON,
    color: 'orange',
    // 一打开只有已安装的列表（一行里放名字、版本、角色、状态和开关，要比导航那一档宽），点一个插件再往右开它的详情
    columns: [{ width: 'preview', components: [pluginsList.id] }],
    search: () => pluginSearchItems(ctx.installedPlugins.list()),
  });
  return { definition, order: PLUGINS_TAB_ORDER };
}
