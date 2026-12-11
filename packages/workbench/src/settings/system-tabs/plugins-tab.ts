import type { SystemSettingsTab } from '@openatelier/client-core';
import { defineComponent, defineModel, defineSettingsTab, z, type Context } from '@openatelier/sdk';
import { webView } from '@openatelier/ui';
import { messages } from './messages.ts';
import { isNeverDirty } from './never-dirty.ts';
import { PluginsNotYetView } from './views/plugins-not-yet-view.tsx';

/** 「插件」页签的 id：从外面打开到这个页签用（需求 0235）。 */
export const PLUGINS_TAB_ID = 'openatelier.settings/plugins-tab';
// 系统页签里排第四（需求 0235）
const PLUGINS_TAB_ORDER = 40;
const PLUGINS_ICON = 'puzzle';

const notYetModel = defineModel({
  type: 'openatelier.settings/plugins-not-yet',
  params: z.object({}),
  commands: {},
  create(_ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: {} };
  },
});

const notYet = defineComponent({
  model: notYetModel,
  views: { web: webView(PluginsNotYetView) },
  tab: {
    title: () => messages.ref('plugins'),
    icon: () => PLUGINS_ICON,
    isDirty: isNeverDirty,
  },
});

/**
 * 「插件」页签（需求 0242）：插件机制第二版的骨架上，旧的列表和详情跟第 1 版的插件表一起删了，这一版只显示一行「这一版
 * 还没有」，市场、已安装、确认卡由 K11 重写。单独一个文件：骨架合回时只换这个页签的内容（需求 0235）。
 */
export function pluginsTabOf(ctx: Context): SystemSettingsTab {
  ctx.components.register(notYet);
  const definition = defineSettingsTab({
    id: PLUGINS_TAB_ID,
    title: messages.ref('plugins'),
    icon: PLUGINS_ICON,
    color: 'orange',
    columns: [{ width: 'preview', components: [notYet.id] }],
  });
  return { definition, order: PLUGINS_TAB_ORDER };
}
