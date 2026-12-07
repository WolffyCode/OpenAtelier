import {
  defineModel,
  z,
  type Context,
  type HostConnectionInfo,
  type InstalledPlugin,
  type ReleaseChannel,
  type SettingsSearchItem,
} from '@openatelier/sdk';
import {
  pluginDetailOf,
  pluginRowOf,
  type PluginDetail,
  type PluginName,
  type PluginRow,
} from './plugin-data.ts';
import { revealCommand } from './revealed-row.ts';

/** 场景：打开一个插件的详情。 */
export const PLUGIN_DETAIL_KIND = 'openatelier.settings/plugin-detail';

const ONLINE_STATE = 'online';

/** 启用、停用、重新加载没成功：哪个插件、为什么（host 回的话，或者没连上本机 host）。 */
export interface PluginActionFailure {
  readonly name: PluginName;
  readonly reason: string;
}

// 有的上下文里没有到 host 的连接（只测页面的），那就当本机 host 不在
function localHostOf(ctx: Context): HostConnectionInfo | undefined {
  return ctx.get('hosts')?.local();
}

function isHostOnline(ctx: Context): boolean {
  return localHostOf(ctx)?.state === ONLINE_STATE;
}

function pluginOf(ctx: Context, id: string): InstalledPlugin | undefined {
  return ctx.installedPlugins.list().find((plugin) => plugin.id === id);
}

// 页面和 host 的插件表变了、本机 host 在线与否变了，都要重算
function followChanges(ctx: Context, update: () => void): readonly (() => void)[] {
  const stopHosts = ctx.get('hosts')?.subscribe(update) ?? (() => undefined);
  return [ctx.installedPlugins.subscribe(update), stopHosts];
}

/** 做一件要经本机 host 的事：成了是 `null`，没成说出是哪个插件、为什么，原因记进日志。 */
async function attempt(
  ctx: Context,
  id: string,
  action: () => Promise<void>,
): Promise<PluginActionFailure | null> {
  try {
    await action();
    return null;
  } catch (error) {
    ctx.logger('settings').warn(`插件 ${id} 的操作没成功`, error);
    const reason = error instanceof Error ? error.message : String(error);
    return { name: pluginOf(ctx, id)?.name ?? id, reason };
  }
}

/** 「插件」页签里每个插件都能搜到：名字，点了开到它的详情。 */
export function pluginSearchItems(
  plugins: readonly InstalledPlugin[],
): readonly SettingsSearchItem[] {
  return plugins.map((plugin) => ({
    title: plugin.name,
    path: [{ kind: PLUGIN_DETAIL_KIND, target: { id: plugin.id } }],
  }));
}

/** 「已安装」列表卡显示什么。 */
export interface PluginsListState {
  /** 软件的完整版本号。 */
  readonly appVersion: string;
  readonly appChannel: ReleaseChannel;
  /** 本机 host 是不是安全模式起的：第三方插件没有启动。 */
  readonly isSafeMode: boolean;
  readonly rows: readonly PluginRow[];
  /** 最近一次开关没成功的原因；成功了、或者换了一个操作是 `null`。 */
  readonly failure: PluginActionFailure | null;
}

function listedIn(ctx: Context): Omit<PluginsListState, 'failure'> {
  const isOnline = isHostOnline(ctx);
  return {
    appVersion: ctx.app.version,
    appChannel: ctx.app.channel,
    isSafeMode: localHostOf(ctx)?.safeMode === true,
    rows: ctx.installedPlugins.list().map((plugin) => pluginRowOf(plugin, isOnline)),
  };
}

/** 「已安装」列表卡：每个插件一行，开关经本机 host 启用、停用；点一行往右开详情。 */
export const pluginsListModel = defineModel({
  type: 'openatelier.settings/plugins-list',
  params: z.object({}),
  commands: {
    open: {
      input: z.object({ id: z.string() }),
      output: z.void(),
      describe: '在右边打开这个插件的详情',
      visibility: 'internal',
      risk: 'read',
    },
    setEnabled: {
      input: z.object({ id: z.string(), isEnabled: z.boolean() }),
      output: z.void(),
      describe: '经本机 host 启用或停用一个插件；没成功时把原因放进状态',
      visibility: 'internal',
      risk: 'privileged',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    const state: PluginsListState = { ...listedIn(ctx), failure: null };
    return {
      state,
      commands: {
        open: async ({ id }) => {
          await ctx.open.request({ kind: PLUGIN_DETAIL_KIND, target: { id } });
        },
        setEnabled: async ({ id, isEnabled }, { getState, setState }) => {
          const failure = await attempt(ctx, id, () =>
            ctx.installedPlugins.setEnabled(id, isEnabled),
          );
          setState({ ...getState(), failure });
        },
      },
      start: (self) => {
        const update = (): void => self.setState({ ...self.getState(), ...listedIn(ctx) });
        followChanges(ctx, update).forEach((stop) => self.signal.onCancel(stop));
      },
    };
  },
});

/** 详情卡显示什么：`detail` 是 `null` 说明这个插件现在没有了。 */
export interface PluginDetailState {
  readonly id: string;
  readonly detail: PluginDetail | null;
  readonly failure: PluginActionFailure | null;
}

function detailOf(ctx: Context, id: string): PluginDetail | null {
  const plugin = pluginOf(ctx, id);
  if (plugin === undefined) {
    return null;
  }
  const app = { channel: ctx.app.channel, api: ctx.app.api };
  return pluginDetailOf(plugin, app, isHostOnline(ctx));
}

/** 一个插件的详情卡：版本、接口级别、会加的东西、用到的服务、来源，顶上写原因；停用、重新加载。 */
export const pluginDetailModel = defineModel({
  type: PLUGIN_DETAIL_KIND,
  params: z.object({ id: z.string() }),
  commands: {
    reveal: revealCommand,
    setEnabled: {
      input: z.object({ isEnabled: z.boolean() }),
      output: z.void(),
      describe: '经本机 host 启用或停用这个插件；没成功时把原因放进状态',
      visibility: 'internal',
      risk: 'privileged',
    },
    reload: {
      input: z.object({}),
      output: z.void(),
      describe: '重新加载这个插件：host 重起后台半，页面重起前端半；没成功时把原因放进状态',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  identity: (state: PluginDetailState) => ({ id: state.id }),
  create(ctx: Context, { id }: { id: string }) {
    const state: PluginDetailState = {
      id,
      detail: detailOf(ctx, id),
      failure: null,
    };
    return {
      state,
      commands: {
        // 搜索、别处打开到这个插件只是开到这张卡，卡里没有要亮一下的行
        reveal: () => undefined,
        setEnabled: async ({ isEnabled }, { getState, setState }) => {
          const failure = await attempt(ctx, id, () =>
            ctx.installedPlugins.setEnabled(id, isEnabled),
          );
          setState({ ...getState(), failure });
        },
        reload: async (_input, { getState, setState }) => {
          const failure = await attempt(ctx, id, () => ctx.installedPlugins.reload(id));
          setState({ ...getState(), failure });
        },
      },
      start: (self) => {
        const update = (): void => self.setState({ ...self.getState(), detail: detailOf(ctx, id) });
        followChanges(ctx, update).forEach((stop) => self.signal.onCancel(stop));
      },
    };
  },
});
