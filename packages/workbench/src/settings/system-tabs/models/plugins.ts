import {
  defineModel,
  isPluginDisabledIn,
  pluginsConfig,
  RemoteError,
  z,
  type Context,
  type HostConnectionInfo,
  type InstalledPlugin,
  type ReleaseChannel,
  type SettingsSearchItem,
  type SettingsStep,
  revealCommandOf,
} from '@openatelier/sdk';
import {
  pluginDetailOf,
  pluginRowOf,
  type ListFacts,
  type PluginDetail,
  type PluginName,
  type PluginRow,
} from './plugin-data.ts';

/** 场景：打开一个插件的详情。 */
export const PLUGIN_DETAIL_KIND = 'openatelier.settings/plugin-detail';

/** 从「插件」页签往右开到这个插件详情的那一步：搜索结果、从外面打开设置（需求 0235）都用它。 */
export function pluginDetailStep(pluginId: string): SettingsStep {
  return { kind: PLUGIN_DETAIL_KIND, target: { id: pluginId } };
}

const ONLINE_STATE = 'online';

/**
 * 启用、停用、重新加载为什么没成功，对用户说成哪一种：`offline` 没连上本机 host；`not-found` host 上没有这个插件；
 * `conflict` host 不让这样改（系统插件不能停用、停用着的不能重新加载）；`unknown` 别的原因，日志里有。界面按它查字典，
 * 不把 host 回的话原样写出来（那是 host 那边的中文，英文界面会冒出来）。
 */
export type PluginActionFailureReason = 'offline' | 'not-found' | 'conflict' | 'unknown';

/** 启用、停用（`toggle`）或重新加载（`reload`）没成功：哪个插件、为什么。 */
export interface PluginActionFailure {
  readonly name: PluginName;
  readonly action: 'toggle' | 'reload';
  readonly reason: PluginActionFailureReason;
}

const REASON_BY_CODE: Partial<Record<RemoteError['code'], PluginActionFailureReason>> = {
  UNAVAILABLE: 'offline',
  UNKNOWN_OUTCOME: 'offline',
  TIMEOUT: 'offline',
  NOT_FOUND: 'not-found',
  CONFLICT: 'conflict',
};

/** 启用、停用、重新加载抛出来的错误，对用户说成哪一种。 */
export function actionFailureReasonOf(error: unknown): PluginActionFailureReason {
  const reason = error instanceof RemoteError ? REASON_BY_CODE[error.code] : undefined;
  return reason ?? 'unknown';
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

function isDisabledInConfig(ctx: Context, pluginId: string): boolean {
  return isPluginDisabledIn(ctx.config.get(pluginsConfig), pluginId);
}

function listFactsOf(ctx: Context): ListFacts {
  return {
    isHostOnline: isHostOnline(ctx),
    isDisabledInConfig: (pluginId) => isDisabledInConfig(ctx, pluginId),
  };
}

// 页面和 host 的插件表变了、本机 host 在线与否变了、配置里的启用停用变了（安全模式下开关显示的是它），都要重算
function followChanges(ctx: Context, update: () => void): readonly (() => void)[] {
  const stopHosts = ctx.get('hosts')?.subscribe(update) ?? (() => undefined);
  return [
    ctx.installedPlugins.subscribe(update),
    stopHosts,
    ctx.config.watch(pluginsConfig, update),
  ];
}

/** 做一件要经本机 host 的事：成了是 `null`，没成说出是哪个插件、为什么，原因记进日志。 */
async function attempt(
  ctx: Context,
  target: { readonly id: string; readonly action: PluginActionFailure['action'] },
  run: () => Promise<void>,
): Promise<PluginActionFailure | null> {
  const { id, action } = target;
  try {
    await run();
    return null;
  } catch (error) {
    ctx.logger('settings').warn(`插件 ${id} 的操作没成功`, error);
    const name = pluginOf(ctx, id)?.name ?? id;
    return { name, action, reason: actionFailureReasonOf(error) };
  }
}

/** 「插件」页签里每个插件都能搜到：名字，点了开到它的详情。 */
export function pluginSearchItems(
  plugins: readonly InstalledPlugin[],
): readonly SettingsSearchItem[] {
  return plugins.map((plugin) => ({
    title: plugin.name,
    path: [pluginDetailStep(plugin.id)],
  }));
}

/** 「已安装」列表卡显示什么。 */
export interface PluginsListState {
  /** 软件的完整版本号。 */
  readonly appVersion: string;
  readonly appChannel: ReleaseChannel;
  /** 本机 host 是不是安全模式起的：第三方插件没有启动。 */
  readonly isSafeMode: boolean;
  /** 本机 host 现在在不在线：不在线时开关都灰着，列表是断开前最后的状态。 */
  readonly isHostOnline: boolean;
  readonly rows: readonly PluginRow[];
  /** 最近一次开关没成功的原因；成功了、或者换了一个操作是 `null`。 */
  readonly failure: PluginActionFailure | null;
}

function listedIn(ctx: Context): Omit<PluginsListState, 'failure'> {
  const facts = listFactsOf(ctx);
  return {
    appVersion: ctx.app.version,
    appChannel: ctx.app.channel,
    isSafeMode: localHostOf(ctx)?.safeMode === true,
    isHostOnline: facts.isHostOnline,
    rows: ctx.installedPlugins.list().map((plugin) => pluginRowOf(plugin, facts)),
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
          await ctx.open.request(pluginDetailStep(id));
        },
        setEnabled: async ({ id, isEnabled }, { getState, setState }) => {
          const failure = await attempt(ctx, { id, action: 'toggle' }, () =>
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
  return pluginDetailOf(plugin, { ...listFactsOf(ctx), app });
}

const pluginDetailParams = z.object({ id: z.string() });

/** 一个插件的详情卡：版本、接口级别、会加的东西、用到的服务、来源，顶上写原因；停用、重新加载。 */
export const pluginDetailModel = defineModel({
  type: PLUGIN_DETAIL_KIND,
  params: pluginDetailParams,
  commands: {
    reveal: revealCommandOf(
      pluginDetailParams,
      '打开到这个插件的详情时调：卡里没有要亮的行，什么都不做',
    ),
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
          const failure = await attempt(ctx, { id, action: 'toggle' }, () =>
            ctx.installedPlugins.setEnabled(id, isEnabled),
          );
          setState({ ...getState(), failure });
        },
        reload: async (_input, { getState, setState }) => {
          const failure = await attempt(ctx, { id, action: 'reload' }, () =>
            ctx.installedPlugins.reload(id),
          );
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
