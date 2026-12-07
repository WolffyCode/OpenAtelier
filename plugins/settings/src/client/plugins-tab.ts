import { defineComponent, defineSettingsTab, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from '../../i18n/messages.ts';
import {
  PLUGIN_DETAIL_KIND,
  pluginDetailModel,
  pluginSearchItems,
  pluginsListModel,
} from './models/plugins.ts';
import { PluginDetailView } from './views/plugin-detail-view.tsx';
import { PluginsListView } from './views/plugins-view.tsx';

const PLUGINS_ICON = 'puzzle';
const isNeverDirty = (): boolean => false;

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

/** 登记「插件」页签：已安装的列表和每个插件的详情，每个插件都能在设置里搜到（需求 0111）。 */
export function registerPluginsTab(ctx: Context): void {
  ctx.components.register(pluginsList);
  ctx.components.register(pluginDetail);
  ctx.settingsTabs.register(
    defineSettingsTab({
      id: 'openatelier.settings/plugins-tab',
      title: messages.ref('plugins'),
      icon: PLUGINS_ICON,
      color: 'orange',
      // 一打开只有已安装的列表（一行里放名字、版本、角色、状态和开关，要比导航那一档宽），点一个插件再往右开它的详情
      columns: [{ width: 'preview', components: [pluginsList.id] }],
      search: () => pluginSearchItems(ctx.installedPlugins.list()),
    }),
  );
}
