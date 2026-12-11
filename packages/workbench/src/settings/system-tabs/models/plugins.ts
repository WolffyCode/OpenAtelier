import type { PluginMarketMethod, PluginMarketView } from '@openatelier/client-core';
import {
  fsContract,
  RemoteError,
  type HostId,
  type PluginLog,
  type pluginsContract,
  type RpcInput,
  type RpcOutput,
} from '@openatelier/protocol';
import {
  defineModel,
  revealCommandOf,
  z,
  type CommandContext,
  type Context,
  type SettingsSearchItem,
  type SettingsStep,
  type WithHost,
} from '@openatelier/sdk';
import {
  DEFAULT_INSTALLED_FILTERS,
  DEFAULT_MARKET_FILTERS,
  updatableIdsOf,
  type InstalledFilters,
  type MarketStatusFilter,
  type PluginFilters,
} from './plugin-pages.ts';
import { shouldAutoCheck } from './plugin-notices.ts';
import { confirmedTargetsOf, type StepFlow, type StepTracking } from './plugin-steps.ts';

/*
 * 「界面插件」页签的模型（需求 0257）：列表（两页）、详情、步骤卡、日志四种卡。数据都从 `ctx.pluginMarket`（本机 host 的插件
 * 列表和确认卡）来，操作都经它发；页面上要的样子由同目录的纯函数算，视图只画。
 */

/** 打开一个插件的详情。 */
export const PLUGIN_DETAIL_KIND = 'openatelier.settings/plugin-detail';
/** 打开一次操作的步骤卡（装、更新、导入、退回）。 */
export const PLUGIN_STEP_KIND = 'openatelier.settings/plugin-step';
/** 打开一个插件的日志。 */
export const PLUGIN_LOG_KIND = 'openatelier.settings/plugin-log';

/** 从「插件」页签往右开到这个插件详情的那一步：搜索结果、提示里的「看详情」、从外面打开设置都用它。 */
export function pluginDetailStep(pluginId: string): SettingsStep {
  return { kind: PLUGIN_DETAIL_KIND, target: { id: pluginId } };
}

function stepCardStep(flow: StepFlow, operationId: string | null): SettingsStep {
  return { kind: PLUGIN_STEP_KIND, target: { flow, operationId } };
}

/** 一件事没做成：哪个操作、host 回的错误码（界面按码选话，不把 host 的中文原样写出来）。 */
export interface PluginActionFailure {
  readonly action: PluginMarketMethod | 'copy';
  readonly code: string;
}

const NOT_CONNECTED: PluginMarketView = { hostId: null, list: undefined, cards: [] };

function marketOf(ctx: Context): PluginMarketView {
  return ctx.get('pluginMarket')?.current() ?? NOT_CONNECTED;
}

// 有的上下文里没有插件市场（只测页面的）：当没连上
function followMarket<State extends { readonly market: PluginMarketView }>(
  ctx: Context,
  self: CommandContext<State>,
  onFirstList: () => void = () => undefined,
): void {
  const service = ctx.get('pluginMarket');
  if (service === undefined) {
    return;
  }
  const update = (): void => {
    const isListMissing = self.getState().market.list === undefined;
    self.setState({ ...self.getState(), market: service.current() });
    if (isListMissing && service.current().list !== undefined) {
      onFirstList();
    }
  };
  self.signal.onCancel(service.subscribe(update));
  update();
}

function failureOf(action: PluginActionFailure['action'], error: unknown): PluginActionFailure {
  return { action, code: error instanceof RemoteError ? error.code : 'INTERNAL' };
}

/**
 * 在你点的那一下里发一个方法：先同步发出去（要亲手点的方法按此刻核），之后只记没做成的原因。`onDone` 是做成以后接着做的
 * （往右开步骤卡、记下操作 id、交出读到的日志）。
 */
function sendInGesture<Output>(
  ctx: Context,
  self: FailureSelf,
  request: {
    readonly action: PluginActionFailure['action'];
    readonly send: () => Promise<Output>;
    readonly onDone?: (output: Output) => Promise<void> | void;
  },
): Promise<void> {
  self.setState({ ...self.getState(), failure: null });
  return request
    .send()
    .then(async (output) => {
      await request.onDone?.(output);
    })
    .catch((error: unknown) => {
      ctx.logger('settings').warn(`插件的 ${request.action} 没做成`, error);
      self.setState({ ...self.getState(), failure: failureOf(request.action, error) });
    });
}

/** 本机 host 的 id；还没连上时回 null，调用方不发。 */
function hostIdOf(ctx: Context): HostId | null {
  return marketOf(ctx).hostId;
}

/**
 * 经本机 host 调一个方法。
 * @throws {@link RemoteError} 还没连上（`UNAVAILABLE`）、要亲手点却不在点击里、host 回的错误
 */
async function callHost<Name extends PluginMarketMethod>(
  ctx: Context,
  method: Name,
  input: WithHost<RpcInput<Methods[Name]>>,
): Promise<RpcOutput<Methods[Name]>> {
  const service = ctx.get('pluginMarket');
  if (service === undefined) {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '没有插件市场' });
  }
  return service.call(method, input);
}

type Methods = typeof pluginsContract.methods;

const GESTURE = { visibility: 'internal', runsInGesture: true } as const;
const OPEN = { visibility: 'internal', risk: 'read' } as const;
const emptyInput = z.object({});
const idInput = z.object({ id: z.string() });
const idsInput = z.object({ ids: z.array(z.string()) });

/** 列表卡显示什么：哪一页、两页各自的筛选、本机 host 的插件市场、最近一次没做成的。 */
export interface PluginsListState {
  readonly page: 'installed' | 'market';
  readonly installedFilters: InstalledFilters;
  readonly marketFilters: PluginFilters<MarketStatusFilter>;
  readonly market: PluginMarketView;
  readonly failure: PluginActionFailure | null;
}

const installedFiltersSchema = z.object({
  query: z.string(),
  category: z.string(),
  kind: z.enum(['all', 'system', 'official', 'personal']),
  status: z.enum(['all', 'enabled', 'disabled', 'updates', 'problems']),
  sort: z.enum(['updates-first', 'name']),
});
const marketFiltersSchema = z.object({
  query: z.string(),
  category: z.string(),
  kind: z.enum(['all', 'system', 'official', 'personal']),
  status: z.enum(['all', 'not-installed', 'installed', 'updates']),
});

const LIST_COMMANDS = {
  setPage: {
    input: z.object({ page: z.enum(['installed', 'market']) }),
    output: z.void(),
    describe: '切到「已安装」或「插件市场」',
    ...OPEN,
  },
  setInstalledFilters: {
    input: installedFiltersSchema,
    output: z.void(),
    describe: '改已安装的搜索、筛选、排序',
    ...OPEN,
  },
  setMarketFilters: {
    input: marketFiltersSchema,
    output: z.void(),
    describe: '改插件市场的搜索、筛选',
    ...OPEN,
  },
  check: { input: emptyInput, output: z.void(), describe: '马上查一次更新', ...OPEN },
  install: {
    input: idsInput,
    output: z.void(),
    describe: '装这几个插件，往右开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  update: {
    input: idsInput,
    output: z.void(),
    describe: '更新这几个插件（空的就是全部更新），往右开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  setEnabled: {
    input: z.object({ id: z.string(), isEnabled: z.boolean() }),
    output: z.void(),
    describe: '启用或停用一个插件',
    ...GESTURE,
    risk: 'privileged',
  },
  reload: {
    input: idInput,
    output: z.void(),
    describe: '重新加载一个插件',
    ...GESTURE,
    risk: 'safe',
  },
  rollback: {
    input: idInput,
    output: z.void(),
    describe: '回到这个插件的上一个版本，往右开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  dismissNotice: {
    input: z.object({ noticeId: z.string() }),
    output: z.void(),
    describe: '关掉一条提示',
    ...OPEN,
  },
  dismissUninstalled: {
    input: idInput,
    output: z.void(),
    describe: '市场里不再显示这个以前装过的个人插件',
    ...OPEN,
  },
  openDetail: { input: idInput, output: z.void(), describe: '往右开这个插件的详情', ...OPEN },
  openLog: { input: idInput, output: z.void(), describe: '往右开这个插件的日志', ...OPEN },
  openImport: {
    input: emptyInput,
    output: z.void(),
    describe: '往右开从本地导入的步骤卡',
    ...OPEN,
  },
} as const;

type ListSelf = CommandContext<PluginsListState>;

// 打开这个页签时（卡建好、切回来显示、第一次收到列表）离上次拉到总清单超过 10 分钟就自己查一次（主人定）；不自动更新
function checkIfStale(ctx: Context, self: ListSelf): void {
  const index = self.getState().market.list?.index;
  if (index !== undefined && shouldAutoCheck(index, Date.now())) {
    void sendInGesture(ctx, self, { action: 'check', send: () => checkNow(ctx) });
  }
}

function checkNow(ctx: Context): Promise<unknown> {
  return callHost(ctx, 'check', withHost(ctx, {}));
}

/**
 * 入参带上本机 host 的 id。
 * @throws {@link RemoteError} 还没连上（`UNAVAILABLE`）
 */
function withHost<Input extends object>(ctx: Context, input: Input): Input & { hostId: HostId } {
  const hostId = hostIdOf(ctx);
  if (hostId === null) {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台' });
  }
  return { ...input, hostId };
}

type FailureSelf = Pick<
  CommandContext<{ readonly failure: PluginActionFailure | null }>,
  'getState' | 'setState'
>;

// 装、更新、退回：发出去，回来的操作 id 往右开步骤卡
function startFlow(
  ctx: Context,
  self: FailureSelf,
  request: {
    readonly action: 'install' | 'update' | 'rollback';
    readonly send: () => Promise<{ readonly operationId: string }>;
  },
): Promise<void> {
  const flow: StepFlow = request.action === 'rollback' ? 'rollback' : 'market';
  return sendInGesture(ctx, self, {
    ...request,
    onDone: async ({ operationId }) => {
      await ctx.open.request(stepCardStep(flow, operationId));
    },
  });
}

/** 装这几个插件，往右开步骤卡。 */
function installPlugins(ctx: Context, self: FailureSelf, ids: readonly string[]): Promise<void> {
  return startFlow(ctx, self, {
    action: 'install',
    send: async () => callHost(ctx, 'install', withHost(ctx, { ids: [...ids] })),
  });
}

/** 更新这几个插件，往右开步骤卡。 */
function updatePlugins(ctx: Context, self: FailureSelf, ids: readonly string[]): Promise<void> {
  return startFlow(ctx, self, {
    action: 'update',
    send: async () => callHost(ctx, 'update', withHost(ctx, { ids: [...ids] })),
  });
}

/** 回到这个插件的上一个版本，往右开步骤卡。 */
function rollbackPlugin(ctx: Context, self: FailureSelf, id: string): Promise<void> {
  return startFlow(ctx, self, {
    action: 'rollback',
    send: async () => callHost(ctx, 'rollback', withHost(ctx, { id })),
  });
}

/** 启用、停用这个插件。 */
function setPluginEnabled(
  ctx: Context,
  self: FailureSelf,
  change: { readonly id: string; readonly isEnabled: boolean },
): Promise<void> {
  const { id, isEnabled } = change;
  return sendInGesture(ctx, self, {
    action: 'setEnabled',
    send: async () => callHost(ctx, 'setEnabled', withHost(ctx, { id, enabled: isEnabled })),
  });
}

/** 重新加载这个插件。 */
function reloadPlugin(ctx: Context, self: FailureSelf, id: string): Promise<void> {
  return sendInGesture(ctx, self, {
    action: 'reload',
    send: async () => callHost(ctx, 'reload', withHost(ctx, { id })),
  });
}

/** 关掉一条提示。 */
function dismissNotice(ctx: Context, self: FailureSelf, noticeId: string): Promise<void> {
  return sendInGesture(ctx, self, {
    action: 'dismissNotice',
    send: async () => callHost(ctx, 'dismissNotice', withHost(ctx, { noticeId })),
  });
}

/** 「插件」页签起始那张卡：已安装和插件市场两页、顶上一条、提示。 */
export const pluginsListModel = defineModel({
  type: 'openatelier.settings/plugins-list',
  params: z.object({}),
  commands: LIST_COMMANDS,
  create(ctx: Context, _params: Record<string, never>) {
    let shown: ListSelf | undefined;
    const state: PluginsListState = {
      page: 'installed',
      installedFilters: DEFAULT_INSTALLED_FILTERS,
      marketFilters: DEFAULT_MARKET_FILTERS,
      market: marketOf(ctx),
      failure: null,
    };
    return {
      state,
      commands: {
        setPage: ({ page }, { getState, setState }) => setState({ ...getState(), page }),
        setInstalledFilters: (installedFilters, { getState, setState }) =>
          setState({ ...getState(), installedFilters }),
        setMarketFilters: (marketFilters, { getState, setState }) =>
          setState({ ...getState(), marketFilters }),
        check: (_input, self) =>
          sendInGesture(ctx, self, { action: 'check', send: () => checkNow(ctx) }),
        install: ({ ids }, self) => installPlugins(ctx, self, ids),
        update: ({ ids }, self) => {
          const list = self.getState().market.list;
          const wanted = ids.length > 0 || list === undefined ? ids : updatableIdsOf(list);
          return updatePlugins(ctx, self, wanted);
        },
        rollback: ({ id }, self) => rollbackPlugin(ctx, self, id),
        setEnabled: (change, self) => setPluginEnabled(ctx, self, change),
        reload: ({ id }, self) => reloadPlugin(ctx, self, id),
        dismissNotice: ({ noticeId }, self) => dismissNotice(ctx, self, noticeId),
        dismissUninstalled: ({ id }, self) =>
          sendInGesture(ctx, self, {
            action: 'dismissUninstalled',
            send: async () => callHost(ctx, 'dismissUninstalled', withHost(ctx, { id })),
          }),
        openDetail: async ({ id }) => {
          await ctx.open.request(pluginDetailStep(id));
        },
        openLog: async ({ id }) => {
          await ctx.open.request({ kind: PLUGIN_LOG_KIND, target: { id } });
        },
        openImport: async () => {
          await ctx.open.request(stepCardStep('import', null));
        },
      },
      start: (self) => {
        shown = self;
        followMarket(ctx, self, () => checkIfStale(ctx, self));
        checkIfStale(ctx, self);
      },
      activate: () => {
        if (shown !== undefined) {
          checkIfStale(ctx, shown);
        }
      },
    };
  },
});

/** 「插件」页签里每个插件都能搜到：名字，点了开到它的详情。 */
export function pluginSearchItems(market: PluginMarketView): readonly SettingsSearchItem[] {
  return (market.list?.plugins ?? []).map((plugin) => ({
    title: plugin.name,
    path: [pluginDetailStep(plugin.id)],
  }));
}

/** 详情卡显示什么：`id` 是哪个插件，卸载那一块展开着没有、勾没勾「设置和数据也移到废纸篓」、卸载的操作 id。 */
export interface PluginDetailState {
  readonly id: string;
  readonly market: PluginMarketView;
  readonly uninstall: {
    readonly isOpen: boolean;
    readonly shouldTrashData: boolean;
    readonly operationId: string | null;
    readonly tracking: StepTracking | null;
  };
  readonly failure: PluginActionFailure | null;
}

const CLOSED_UNINSTALL: PluginDetailState['uninstall'] = {
  isOpen: false,
  shouldTrashData: false,
  operationId: null,
  tracking: null,
};

const detailParams = z.object({ id: z.string() });

const DETAIL_COMMANDS = {
  reveal: revealCommandOf(detailParams, '打开到这个插件的详情时调：卡里没有要亮的行，什么都不做'),
  install: {
    input: emptyInput,
    output: z.void(),
    describe: '装这个插件，往右开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  update: {
    input: emptyInput,
    output: z.void(),
    describe: '更新这个插件，往右开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  rollback: {
    input: emptyInput,
    output: z.void(),
    describe: '回到上一个版本，往右开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  setEnabled: {
    input: z.object({ isEnabled: z.boolean() }),
    output: z.void(),
    describe: '启用或停用这个插件',
    ...GESTURE,
    risk: 'privileged',
  },
  reload: {
    input: emptyInput,
    output: z.void(),
    describe: '重新加载这个插件',
    ...GESTURE,
    risk: 'safe',
  },
  openLog: { input: emptyInput, output: z.void(), describe: '往右开这个插件的日志', ...OPEN },
  dismissNotice: {
    input: z.object({ noticeId: z.string() }),
    output: z.void(),
    describe: '关掉这个插件的一条提示',
    ...OPEN,
  },
  startUninstall: {
    input: emptyInput,
    output: z.void(),
    describe: '展开卸载那一块：向 host 要卸载的确认卡',
    ...GESTURE,
    risk: 'destructive',
  },
  setTrashData: {
    input: z.object({ shouldTrashData: z.boolean() }),
    output: z.void(),
    describe: '勾选、取消「同时把它的设置和数据移到废纸篓」',
    ...OPEN,
  },
  confirmUninstall: {
    input: emptyInput,
    output: z.void(),
    describe: '确认卸载：交确认卡和那一勾',
    ...GESTURE,
    risk: 'destructive',
  },
  cancelUninstall: {
    input: emptyInput,
    output: z.void(),
    describe: '收起卸载那一块，取消这次卸载',
    ...OPEN,
  },
} as const;

type DetailSelf = CommandContext<PluginDetailState>;

function confirmUninstall(ctx: Context, self: DetailSelf): Promise<void> {
  const { uninstall, market } = self.getState();
  const card = market.cards.find((each) => each.operationId === uninstall.operationId);
  if (card === undefined || uninstall.tracking === null) {
    return Promise.resolve();
  }
  const tracking: StepTracking = { ...uninstall.tracking, confirmed: confirmedTargetsOf(card, []) };
  self.setState({ ...self.getState(), uninstall: { ...uninstall, tracking } });
  return sendInGesture(ctx, self, {
    action: 'confirm',
    send: async () =>
      callHost(
        ctx,
        'confirm',
        withHost(ctx, {
          cardId: card.id,
          unchecked: [],
          shouldTrashData: uninstall.shouldTrashData,
        }),
      ),
  });
}

function cancelUninstall(ctx: Context, self: DetailSelf): Promise<void> {
  const { operationId } = self.getState().uninstall;
  self.setState({ ...self.getState(), uninstall: CLOSED_UNINSTALL });
  if (operationId === null) {
    return Promise.resolve();
  }
  return sendInGesture(ctx, self, {
    action: 'cancel',
    send: async () => callHost(ctx, 'cancel', withHost(ctx, { operationId })),
  });
}

function startUninstall(ctx: Context, self: DetailSelf, id: string): Promise<void> {
  const opened = { ...CLOSED_UNINSTALL, isOpen: true };
  self.setState({ ...self.getState(), uninstall: opened });
  return sendInGesture(ctx, self, {
    action: 'uninstall',
    send: async () => callHost(ctx, 'uninstall', withHost(ctx, { id })),
    onDone: ({ operationId }) => {
      const tracking: StepTracking = {
        flow: 'uninstall',
        operationId,
        confirmed: null,
        isCanceled: false,
      };
      self.setState({
        ...self.getState(),
        uninstall: { ...self.getState().uninstall, operationId, tracking },
      });
    },
  });
}

/** 一个插件的详情卡：版本、状态和出路、要求、能力、加了什么、谁在用它、卸载。 */
export const pluginDetailModel = defineModel({
  type: PLUGIN_DETAIL_KIND,
  params: detailParams,
  commands: DETAIL_COMMANDS,
  identity: (state: PluginDetailState) => ({ id: state.id }),
  create(ctx: Context, { id }: { id: string }) {
    const state: PluginDetailState = {
      id,
      market: marketOf(ctx),
      uninstall: CLOSED_UNINSTALL,
      failure: null,
    };
    return {
      state,
      commands: {
        // 搜索、别处打开到这个插件只是开到这张卡，卡里没有要亮一下的行
        reveal: () => undefined,
        install: (_input, self) => installPlugins(ctx, self, [id]),
        update: (_input, self) => updatePlugins(ctx, self, [id]),
        rollback: (_input, self) => rollbackPlugin(ctx, self, id),
        setEnabled: ({ isEnabled }, self) => setPluginEnabled(ctx, self, { id, isEnabled }),
        reload: (_input, self) => reloadPlugin(ctx, self, id),
        openLog: async () => {
          await ctx.open.request({ kind: PLUGIN_LOG_KIND, target: { id } });
        },
        dismissNotice: ({ noticeId }, self) => dismissNotice(ctx, self, noticeId),
        startUninstall: (_input, self) => startUninstall(ctx, self, id),
        setTrashData: ({ shouldTrashData }, { getState, setState }) =>
          setState({ ...getState(), uninstall: { ...getState().uninstall, shouldTrashData } }),
        confirmUninstall: (_input, self) => confirmUninstall(ctx, self),
        cancelUninstall: (_input, self) => cancelUninstall(ctx, self),
      },
      start: (self) => followMarket(ctx, self),
    };
  },
});

/** 步骤卡显示什么：跟着的那次操作、导入时输的路径、勾掉的插件、最近一次没做成的。 */
export interface PluginStepState {
  readonly tracking: StepTracking;
  readonly market: PluginMarketView;
  /** 导入：主机上包的路径。 */
  readonly path: string;
  /** 导入：照路径框里的字补全的主机上的路径（文件夹和 .oaplugin）。 */
  readonly suggestions: readonly string[];
  /** 确认卡上勾掉的（一起改过的那几个能勾掉）。 */
  readonly unchecked: readonly string[];
  readonly failure: PluginActionFailure | null;
}

const stepParams = z.object({
  flow: z.enum(['market', 'import', 'rollback', 'uninstall']),
  operationId: z.string().nullable(),
});

const STEP_COMMANDS = {
  reveal: revealCommandOf(stepParams, '打开到这张步骤卡时调：什么都不做'),
  setPath: {
    input: z.object({ path: z.string() }),
    output: z.void(),
    describe: '改要导入的包的路径',
    ...OPEN,
  },
  importLocal: {
    input: emptyInput,
    output: z.void(),
    describe: '导入路径上的那个包',
    ...GESTURE,
    risk: 'privileged',
  },
  setChecked: {
    input: z.object({ id: z.string(), isChecked: z.boolean() }),
    output: z.void(),
    describe: '确认卡上勾上、勾掉一个插件',
    ...OPEN,
  },
  confirm: {
    input: emptyInput,
    output: z.void(),
    describe: '确认这张卡：装、更新、导入、退回',
    ...GESTURE,
    risk: 'privileged',
  },
  cancel: { input: emptyInput, output: z.void(), describe: '取消这次操作', ...OPEN },
  openDetail: { input: idInput, output: z.void(), describe: '往右开这个插件的详情', ...OPEN },
} as const;

type StepSelf = CommandContext<PluginStepState>;

const PACKAGE_EXTENSION = '.oaplugin';
const SUGGESTION_LIMIT = 20;

/** 主机上照这几个字补全的路径：文件夹和 .oaplugin 包；连不上、出错就不给（路径框照样能手写）。 */
async function suggestionsFor(ctx: Context, path: string): Promise<string[]> {
  const hosts = ctx.get('hosts');
  const hostId = hostIdOf(ctx);
  if (hosts === undefined || hostId === null || path.trim() === '') {
    return [];
  }
  try {
    const { items } = await hosts
      .proxy(fsContract)
      .call('suggest', { hostId, input: path, kinds: ['dir', 'file'], limit: SUGGESTION_LIMIT });
    return items
      .filter((item) => item.kind === 'dir' || item.path.endsWith(PACKAGE_EXTENSION))
      .map((item) => item.path);
  } catch (error) {
    // 补全只是帮手：出错不挡导入，记一条
    ctx.logger('settings').warn('补全插件包的路径没成', error);
    return [];
  }
}

// 导入卡一打开，路径框先放主机的「下载」目录（包多半是下载来的）；没有就空着
async function startAtDownloads(ctx: Context, self: StepSelf): Promise<void> {
  const hosts = ctx.get('hosts');
  const hostId = hostIdOf(ctx);
  if (hosts === undefined || hostId === null) {
    return;
  }
  try {
    const places = await hosts.proxy(fsContract).call('places', { hostId });
    const start = places.known.downloads ?? places.known.home;
    if (self.getState().path === '') {
      self.setState({ ...self.getState(), path: `${start}/` });
    }
  } catch (error) {
    ctx.logger('settings').warn('读不到主机的「下载」目录', error);
  }
}

function importNow(ctx: Context, self: StepSelf): Promise<void> {
  const { path, tracking } = self.getState();
  const source = { kind: 'path', path: path.trim() } as const;
  return sendInGesture(ctx, self, {
    action: 'importLocal',
    send: async () => callHost(ctx, 'importLocal', withHost(ctx, { source })),
    onDone: ({ operationId }) => {
      self.setState({ ...self.getState(), tracking: { ...tracking, operationId } });
    },
  });
}

function confirmStep(ctx: Context, self: StepSelf): Promise<void> {
  const { tracking, market, unchecked } = self.getState();
  const card = market.cards.find((each) => each.operationId === tracking.operationId);
  if (card === undefined) {
    return Promise.resolve();
  }
  const confirmed = confirmedTargetsOf(card, unchecked);
  self.setState({ ...self.getState(), tracking: { ...tracking, confirmed } });
  return sendInGesture(ctx, self, {
    action: 'confirm',
    send: async () =>
      callHost(ctx, 'confirm', withHost(ctx, { cardId: card.id, unchecked: [...unchecked] })),
  });
}

function cancelStep(ctx: Context, self: StepSelf): Promise<void> {
  const { tracking } = self.getState();
  self.setState({ ...self.getState(), tracking: { ...tracking, isCanceled: true } });
  const { operationId } = tracking;
  if (operationId === null) {
    return Promise.resolve();
  }
  return sendInGesture(ctx, self, {
    action: 'cancel',
    send: async () => callHost(ctx, 'cancel', withHost(ctx, { operationId })),
  });
}

/** 一次装、更新、导入、退回的步骤卡。 */
export const pluginStepModel = defineModel({
  type: PLUGIN_STEP_KIND,
  params: stepParams,
  commands: STEP_COMMANDS,
  identity: (state: PluginStepState) => ({
    flow: state.tracking.flow,
    operationId: state.tracking.operationId,
  }),
  create(ctx: Context, params: z.output<typeof stepParams>) {
    const state: PluginStepState = {
      tracking: { ...params, confirmed: null, isCanceled: false },
      market: marketOf(ctx),
      path: '',
      suggestions: [],
      unchecked: [],
      failure: null,
    };
    return {
      state,
      commands: {
        reveal: () => undefined,
        setPath: async ({ path }, self) => {
          self.setState({ ...self.getState(), path });
          const suggestions = await suggestionsFor(ctx, path);
          // 等补全的时候又改了字：这一份作废
          if (self.getState().path === path) {
            self.setState({ ...self.getState(), suggestions });
          }
        },
        importLocal: (_input, self) => importNow(ctx, self),
        setChecked: ({ id, isChecked }, { getState, setState }) => {
          const others = getState().unchecked.filter((each) => each !== id);
          setState({ ...getState(), unchecked: isChecked ? others : [...others, id] });
        },
        confirm: (_input, self) => confirmStep(ctx, self),
        cancel: (_input, self) => cancelStep(ctx, self),
        openDetail: async ({ id }) => {
          await ctx.open.request(pluginDetailStep(id));
        },
      },
      start: (self) => {
        followMarket(ctx, self);
        if (params.flow === 'import') {
          void startAtDownloads(ctx, self);
        }
      },
    };
  },
});

/** 日志卡显示什么：读到的行，还没读回来是 null；读不出时是没做成的原因。 */
export interface PluginLogState {
  readonly id: string;
  readonly log: PluginLog | null;
  readonly failure: PluginActionFailure | null;
}

const logParams = z.object({ id: z.string() });

/** 一个插件的日志卡：host 日志里提到它的最近几行，「刷新」再读一次。 */
export const pluginLogModel = defineModel({
  type: PLUGIN_LOG_KIND,
  params: logParams,
  commands: {
    reveal: revealCommandOf(logParams, '打开到这个插件的日志时调：什么都不做'),
    refresh: { input: emptyInput, output: z.void(), describe: '再读一次日志', ...OPEN },
    copy: {
      input: emptyInput,
      output: z.void(),
      describe: '把读到的日志拷进系统剪贴板',
      ...GESTURE,
      risk: 'safe',
    },
  },
  identity: (state: PluginLogState) => ({ id: state.id }),
  create(ctx: Context, { id }: { id: string }) {
    const state: PluginLogState = { id, log: null, failure: null };
    const read = (self: Pick<CommandContext<PluginLogState>, 'getState' | 'setState'>) =>
      sendInGesture(ctx, self, {
        action: 'readLog',
        send: async () => callHost(ctx, 'readLog', withHost(ctx, { id })),
        onDone: (log) => self.setState({ ...self.getState(), log }),
      });
    return {
      state,
      commands: {
        reveal: () => undefined,
        refresh: (_input, self) => read(self),
        copy: (_input, self) => {
          const lines = self.getState().log?.lines ?? [];
          const text = lines.map((line) => `${line.at} ${line.level} ${line.text}`).join('\n');
          return sendInGesture(ctx, self, {
            action: 'copy',
            send: async () => {
              const clipboard = ctx.get('clipboard');
              if (clipboard === undefined) {
                throw new RemoteError({ code: 'UNAVAILABLE', message: '没有剪贴板' });
              }
              await clipboard.writeText(text);
            },
          });
        },
      },
      start: (self) => {
        void read(self);
      },
    };
  },
});
