import {
  defineModel,
  diagnosticsOf,
  type PluginMarketMethod,
  type PluginMarketView,
  revealCommandOf,
  z,
  type CommandContext,
  type Context,
  type PluginMarketApi,
  fsContract,
  RemoteError,
  type PluginList,
  type PluginLog,
  type pluginsContract,
  type RpcInput,
  type RpcOutput,
} from '@openatelier/sdk';
import type { SettingsSearchItem, SettingsStep } from '../registry/settings-definitions.ts';
import {
  cardContextOf,
  installedCardOf,
  marketCardOf,
  updatableIdsOf,
  type PluginCardAction,
} from './plugin-cards.ts';
import { disableImpactOf, type DetailUninstallState } from './plugin-detail.ts';
import { noticesOf, shouldAutoCheck, type NoticeAction } from './plugin-notices.ts';
import {
  DEFAULT_INSTALLED_FILTERS,
  DEFAULT_MARKET_FILTERS,
  type InstalledFilters,
  type MarketStatusFilter,
  type PluginFilters,
} from './plugin-pages.ts';
import {
  confirmedTargetsOf,
  RETRY_ACTIONS,
  STEP_FLOWS,
  stepCardOf,
  type StepFlow,
  type StepRetry,
  type StepTracking,
} from './plugin-steps.ts';

/*
 * 「界面插件」页签的模型（需求 0257）：列表（两页）、详情、步骤卡、日志四种卡。数据都从内核的插件表门面（需求 0283，装的时候交进来；本机 host 的插件
 * 列表和确认卡）来，操作都经它发；页面上要的样子由同目录的纯函数算，视图只画、只发命令。
 */

/** 打开一个插件的详情。 */
export const PLUGIN_DETAIL_KIND = 'openatelier.settings/plugin-detail';
/** 打开一次操作的步骤卡（装、更新、导入、退回）。 */
export const PLUGIN_STEP_KIND = 'openatelier.settings/plugin-step';
/** 打开一个插件的日志。 */
export const PLUGIN_LOG_KIND = 'openatelier.settings/plugin-log';

/** 从「界面插件」页往下开到这个插件详情的那一层：搜索结果、提示里的「看详情」、点卡片、画布上的占位都用它。 */
export function pluginDetailStep(pluginId: string): SettingsStep {
  return { kind: PLUGIN_DETAIL_KIND, target: { id: pluginId } };
}

/** 往下开一层一次操作的步骤卡：还没回操作 id 的（导入还没点「导入」）是 null；`retry` 是没做成时重发的那一次。 */
export function stepCardStep(
  flow: StepFlow,
  retry: StepRetry | null,
  operationId: string | null,
): SettingsStep {
  const target = retry === null ? null : { action: retry.action, ids: [...retry.ids] };
  return { kind: PLUGIN_STEP_KIND, target: { flow, operationId, retry: target } };
}

function logStep(pluginId: string): SettingsStep {
  return { kind: PLUGIN_LOG_KIND, target: { id: pluginId } };
}

/** 一件事没做成：哪个操作、host 回的错误码（界面按码选话，不把 host 的中文原样写出来）。 */
export interface PluginActionFailure {
  readonly action: PluginMarketMethod | 'copy';
  readonly code: string;
}

// 跟着插件表：模型开着时一直订着，列表第一次到手时调 `onFirstList`
function followMarket<State extends { readonly market: PluginMarketView }>(
  pluginMarket: PluginMarketApi,
  self: CommandContext<State>,
  onFirstList: () => void = () => undefined,
): void {
  const update = (): void => {
    const isListMissing = self.getState().market.list === undefined;
    self.setState({ ...self.getState(), market: pluginMarket.view() });
    if (isListMissing && pluginMarket.view().list !== undefined) {
      onFirstList();
    }
  };
  self.signal.onCancel(pluginMarket.subscribe(update));
  update();
}

function failureOf(action: PluginActionFailure['action'], error: unknown): PluginActionFailure {
  return { action, code: error instanceof RemoteError ? error.code : 'INTERNAL' };
}

type FailureSelf = Pick<
  CommandContext<{ readonly failure: PluginActionFailure | null }>,
  'getState' | 'setState'
>;

/**
 * 在你点的那一下里发一个方法：先同步发出去（要亲手点的方法按此刻核），之后只记没做成的原因。`onDone` 是做成以后接着做的
 * （往下开一层步骤卡、记下操作 id、交出读到的日志）。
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

/** 拷进系统剪贴板（日志、插件版本信息）：没有剪贴板、写不进去都记成没做成，页上写原因。 */
function copyToClipboard(ctx: Context, self: FailureSelf, text: string): Promise<void> {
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
}

type Methods = typeof pluginsContract.methods;

/** 「界面插件」页的命令要用的两样：模型的 ctx，和经 links 交进来的内核插件表门面（需求 0283）。 */
interface MarketAccess {
  readonly ctx: Context;
  readonly pluginMarket: PluginMarketApi;
}

/** 本机 host 的插件市场；有的上下文里没有（只测页面的），当没连上。 */

/**
 * 经本机 host 调一个方法，入参带上本机 host 的 id。「没有插件市场」「没连上」只在这里判（需求 0260 一审 S3、复审建议）。
 * @throws {@link RemoteError} 没有插件市场、还没连上（`UNAVAILABLE`）、要亲手点却不在点击里、host 回的错误
 */
function callHost<Name extends PluginMarketMethod>(
  pluginMarket: PluginMarketApi,
  method: Name,
  input: RpcInput<Methods[Name]>,
): Promise<RpcOutput<Methods[Name]>>;
// 实现不按方法名分：泛型的方法名下 WithHost 的条件类型解不开，入参补上 hostId 对不上；按方法名检查入参交给上面那个签名
async function callHost(
  pluginMarket: PluginMarketApi,
  method: PluginMarketMethod,
  input: object,
): Promise<unknown> {
  const { hostId } = pluginMarket.view();
  if (hostId === null) {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台' });
  }
  return pluginMarket.call(method, { ...input, hostId });
}

const GESTURE = { visibility: 'internal', runsInGesture: true } as const;
const OPEN = { visibility: 'internal', risk: 'read' } as const;
const emptyInput = z.object({});
const idInput = z.object({ id: z.string() });

// 每种操作的步骤卡走哪一种流程、发 host 的哪个方法
const FLOW_ACTIONS = {
  install: { flow: 'market', method: 'install' },
  update: { flow: 'market', method: 'update' },
  reinstall: { flow: 'market', method: 'reinstall' },
  rollback: { flow: 'rollback', method: 'rollback' },
  'restore-bundled': { flow: 'restore', method: 'restoreBundled' },
} as const satisfies Readonly<
  Record<StepRetry['action'], { readonly flow: StepFlow; readonly method: PluginMarketMethod }>
>;

// 装、更新、退回、装回自带的：发出去，回来的操作 id 往下开步骤卡（记着发的是什么，没做成能重试）
function startFlow(
  { ctx, pluginMarket }: MarketAccess,
  self: FailureSelf,
  retry: StepRetry,
): Promise<void> {
  const { flow, method } = FLOW_ACTIONS[retry.action];
  return sendInGesture(ctx, self, {
    action: method,
    send: async () => sendFlow(pluginMarket, retry),
    onDone: async ({ operationId }) => {
      await ctx.open.request(stepCardStep(flow, retry, operationId));
    },
  });
}

/**
 * 发一次装、更新、重新装一次、退回、装回软件自带的，回操作 id。「插件」页签自己和从别处装（画布上的占位）都走它。
 * @throws {@link RemoteError}：见 {@link callHost}
 */
export function sendFlow(
  pluginMarket: PluginMarketApi,
  retry: StepRetry,
): Promise<{ readonly operationId: string }> {
  const ids = [...retry.ids];
  const { method } = FLOW_ACTIONS[retry.action];
  if (method === 'rollback' || method === 'reinstall') {
    return callHost(pluginMarket, method, { id: ids[0] ?? '' });
  }
  return callHost(pluginMarket, method, { ids });
}

/** 启用、停用这个插件。 */
function setPluginEnabled(
  { ctx, pluginMarket }: MarketAccess,
  self: FailureSelf,
  change: { readonly id: string; readonly isEnabled: boolean },
): Promise<void> {
  const { id, isEnabled } = change;
  return sendInGesture(ctx, self, {
    action: 'setEnabled',
    send: async () => callHost(pluginMarket, 'setEnabled', { id, enabled: isEnabled }),
  });
}

/** 重新加载这个插件。 */
function reloadPlugin(
  { ctx, pluginMarket }: MarketAccess,
  self: FailureSelf,
  id: string,
): Promise<void> {
  return sendInGesture(ctx, self, {
    action: 'reload',
    send: async () => callHost(pluginMarket, 'reload', { id }),
  });
}

/** 关掉一条提示。 */
function dismissNotice(
  { ctx, pluginMarket }: MarketAccess,
  self: FailureSelf,
  noticeId: string,
): Promise<void> {
  return sendInGesture(ctx, self, {
    action: 'dismissNotice',
    send: async () => callHost(pluginMarket, 'dismissNotice', { noticeId }),
  });
}

/** 列表卡显示什么：哪一页、两页各自的筛选、停用前展开着的是哪一个、本机 host 的插件市场、最近一次没做成的。 */
interface PluginsListState {
  readonly page: 'installed' | 'market';
  readonly installedFilters: InstalledFilters;
  readonly marketFilters: PluginFilters<MarketStatusFilter>;
  readonly disablingId: string | null;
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
const noticeActionSchema = z.enum([
  'details',
  'logs',
  'reload',
  'rollback',
  'update',
  'reinstall',
  'import',
  'update-all',
  'check',
]);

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
  updateAll: {
    input: emptyInput,
    output: z.void(),
    describe: '更新所有有新版本、能装的插件（要先更新软件的不带），往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  runCardAction: {
    input: idInput,
    output: z.void(),
    describe:
      '点这个插件卡上的主操作：安装、更新、再试一次、回到上一个版本、看日志、看详情、从本地导入、开关（停用前有影响先展开说）',
    ...GESTURE,
    risk: 'privileged',
  },
  confirmDisable: {
    input: idInput,
    output: z.void(),
    describe: '看过影响以后停用这个插件',
    ...GESTURE,
    risk: 'privileged',
  },
  cancelDisable: { input: emptyInput, output: z.void(), describe: '收起停用前那一块', ...OPEN },
  runNoticeAction: {
    input: z.object({ key: z.string(), action: noticeActionSchema }),
    output: z.void(),
    describe: '点顶上一条提示的出路：看详情、看日志、重新加载、回到上一个版本、全部更新、重试',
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
  restoreBundled: {
    input: idInput,
    output: z.void(),
    describe: '「安装 ▾」里的「装回软件自带的」：不用下载，往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  openDetail: { input: idInput, output: z.void(), describe: '往下开这个插件的详情', ...OPEN },
  openImport: {
    input: emptyInput,
    output: z.void(),
    describe: '往下开从本地导入的步骤卡',
    ...OPEN,
  },
  copyVersions: {
    input: emptyInput,
    output: z.void(),
    describe:
      '已安装最下面「拷贝插件版本信息」：软件版本、插件接口级别、每个装着的插件的版本和状态，跟「主机 › 概览」拷的诊断信息同一份',
    ...GESTURE,
    risk: 'safe',
  },
} as const;

type ListSelf = CommandContext<PluginsListState>;

/** 更新所有能更新的；一个都没有、或者连不上（按钮灰着）就什么都不发。 */
function updateAll(
  { ctx, pluginMarket }: MarketAccess,
  self: FailureSelf,
  list: PluginList,
): Promise<void> {
  const ids = updatableIdsOf(list);
  if (ids.length === 0 || cardContextOf(list).isOffline) {
    return Promise.resolve();
  }
  return startFlow({ ctx, pluginMarket }, self, { action: 'update', ids });
}

// 开关：开着的先看停用有没有影响，有就在卡下面展开说（定稿第 4.4.8 节），没有直接停；关着的直接启用
function toggle({ ctx, pluginMarket }: MarketAccess, self: ListSelf, id: string): Promise<void> {
  const { list } = self.getState().market;
  const plugin = list?.plugins.find((each) => each.id === id);
  if (list === undefined || plugin === undefined) {
    return Promise.resolve();
  }
  const isTurningOff = plugin.isEnabled;
  if (isTurningOff && disableImpactOf(plugin, list) !== null) {
    self.setState({ ...self.getState(), disablingId: id });
    return Promise.resolve();
  }
  return setPluginEnabled({ ctx, pluginMarket }, self, { id, isEnabled: !isTurningOff });
}

// 卡上的主操作是什么由卡片模型按此刻的列表定（视图点的就是它画出来的那一个）；只写出来的那几种什么都不做
function cardActionOf(state: PluginsListState, id: string): PluginCardAction | undefined {
  const { list } = state.market;
  const plugin = list?.plugins.find((each) => each.id === id);
  if (list === undefined || plugin === undefined) {
    return undefined;
  }
  const cardOf = state.page === 'installed' ? installedCardOf : marketCardOf;
  const card = cardOf(plugin, cardContextOf(list));
  return card.isActionEnabled ? card.action : undefined;
}

function runCardAction(
  { ctx, pluginMarket }: MarketAccess,
  self: ListSelf,
  id: string,
): Promise<void> {
  const action = cardActionOf(self.getState(), id);
  const runs: Partial<Record<PluginCardAction['kind'], () => Promise<void>>> = {
    install: () => startFlow({ ctx, pluginMarket }, self, { action: 'install', ids: [id] }),
    update: () => startFlow({ ctx, pluginMarket }, self, { action: 'update', ids: [id] }),
    reinstall: () => startFlow({ ctx, pluginMarket }, self, { action: 'reinstall', ids: [id] }),
    rollback: () => startFlow({ ctx, pluginMarket }, self, { action: 'rollback', ids: [id] }),
    retry: () => reloadPlugin({ ctx, pluginMarket }, self, id),
    toggle: () => toggle({ ctx, pluginMarket }, self, id),
    logs: () => openStep(ctx, logStep(id)),
    details: () => openStep(ctx, pluginDetailStep(id)),
    import: () => openImportStep({ ctx, pluginMarket }),
  };
  const run = action === undefined ? undefined : runs[action.kind];
  return run === undefined ? Promise.resolve() : run();
}

async function openStep(ctx: Context, step: SettingsStep): Promise<void> {
  await ctx.open.request(step);
}

/**
 * 往下开从本地导入的步骤卡（需求 0257、0260）：先问主机的「下载」目录（包多半是下载来的，没有就用家目录），开卡时就放进路径框。
 * 卡建出来以后不再往框里写：晚到的默认值会跟你正在输入的字抢先后、拼在一起（Mac mini 上端到端偶发过）。问不到就空着开。
 */
async function openImportStep({ ctx, pluginMarket }: MarketAccess): Promise<void> {
  const startPath = await importStartPathOf({ ctx, pluginMarket });
  const target = { flow: 'import', operationId: null, retry: null, startPath };
  await openStep(ctx, { kind: PLUGIN_STEP_KIND, target });
}

// 主机的「下载」目录，没有就家目录，末尾带「/」好接着补全；没连上、问不到是空的
async function importStartPathOf({ ctx, pluginMarket }: MarketAccess): Promise<string> {
  const hosts = ctx.get('hosts');
  const { hostId } = pluginMarket.view();
  if (hosts === undefined || hostId === null) {
    return '';
  }
  try {
    const places = await hosts.proxy(fsContract).call('places', { hostId });
    return `${places.known.downloads ?? places.known.home}/`;
  } catch (error) {
    // 起始路径只是帮手：问不到照样开卡，空着让你自己填
    ctx.logger('settings').warn('读不到主机的「下载」目录', error);
    return '';
  }
}

// 提示的出路：只认这条提示此刻真带着的（视图画出来的就是这些）
function runNoticeAction(
  { ctx, pluginMarket }: MarketAccess,
  self: ListSelf,
  request: { readonly key: string; readonly action: NoticeAction },
): Promise<void> {
  const { list } = self.getState().market;
  const notice =
    list === undefined ? undefined : noticesOf(list).find((each) => each.key === request.key);
  if (list === undefined || notice === undefined || !notice.actions.includes(request.action)) {
    return Promise.resolve();
  }
  const id = notice.pluginId ?? '';
  const runs: Readonly<Record<NoticeAction, () => Promise<void>>> = {
    details: () => openStep(ctx, pluginDetailStep(id)),
    logs: () => openStep(ctx, logStep(id)),
    reload: () => reloadPlugin({ ctx, pluginMarket }, self, id),
    rollback: () => startFlow({ ctx, pluginMarket }, self, { action: 'rollback', ids: [id] }),
    update: () => startFlow({ ctx, pluginMarket }, self, { action: 'update', ids: [id] }),
    reinstall: () => startFlow({ ctx, pluginMarket }, self, { action: 'reinstall', ids: [id] }),
    import: () => openImportStep({ ctx, pluginMarket }),
    'update-all': () => updateAll({ ctx, pluginMarket }, self, list),
    check: () => checkNow({ ctx, pluginMarket }, self),
  };
  return runs[request.action]();
}

function checkNow({ ctx, pluginMarket }: MarketAccess, self: FailureSelf): Promise<void> {
  return sendInGesture(ctx, self, {
    action: 'check',
    send: async () => callHost(pluginMarket, 'check', {}),
  });
}

/**
 * 打开这个页签时（卡建好、切回来显示、第一次收到列表）离上次拉到总清单超过 10 分钟就自己查一次（主人定），不自动更新。三处都
 * 走这一个口子：上一次自己查的还没回来就不再发（建好和显示是挨着来的，host 还没推「在查」，不挡就会连发两次）。
 */
function autoCheckerOf({ ctx, pluginMarket }: MarketAccess): (self: ListSelf) => void {
  let isPending = false;
  return (self) => {
    const index = self.getState().market.list?.index;
    if (isPending || index === undefined || !shouldAutoCheck(index, Date.now())) {
      return;
    }
    isPending = true;
    void checkNow({ ctx, pluginMarket }, self).finally(() => {
      isPending = false;
    });
  };
}

function listCommandsOf({ ctx, pluginMarket }: MarketAccess) {
  return {
    setPage: ({ page }: { page: PluginsListState['page'] }, { getState, setState }: ListSelf) =>
      setState({ ...getState(), page }),
    setInstalledFilters: (installedFilters: InstalledFilters, { getState, setState }: ListSelf) =>
      setState({ ...getState(), installedFilters }),
    setMarketFilters: (
      marketFilters: PluginFilters<MarketStatusFilter>,
      { getState, setState }: ListSelf,
    ) => setState({ ...getState(), marketFilters }),
    check: (_input: unknown, self: ListSelf) => checkNow({ ctx, pluginMarket }, self),
    updateAll: (_input: unknown, self: ListSelf) => {
      const { list } = self.getState().market;
      return list === undefined ? Promise.resolve() : updateAll({ ctx, pluginMarket }, self, list);
    },
    runCardAction: ({ id }: { id: string }, self: ListSelf) =>
      runCardAction({ ctx, pluginMarket }, self, id),
    confirmDisable: ({ id }: { id: string }, self: ListSelf) => {
      self.setState({ ...self.getState(), disablingId: null });
      return setPluginEnabled({ ctx, pluginMarket }, self, { id, isEnabled: false });
    },
    cancelDisable: (_input: unknown, { getState, setState }: ListSelf) =>
      setState({ ...getState(), disablingId: null }),
    runNoticeAction: (request: { key: string; action: NoticeAction }, self: ListSelf) =>
      runNoticeAction({ ctx, pluginMarket }, self, request),
    dismissNotice: ({ noticeId }: { noticeId: string }, self: ListSelf) =>
      dismissNotice({ ctx, pluginMarket }, self, noticeId),
    dismissUninstalled: ({ id }: { id: string }, self: ListSelf) =>
      sendInGesture(ctx, self, {
        action: 'dismissUninstalled',
        send: async () => callHost(pluginMarket, 'dismissUninstalled', { id }),
      }),
    restoreBundled: ({ id }: { id: string }, self: ListSelf) =>
      startFlow({ ctx, pluginMarket }, self, { action: 'restore-bundled', ids: [id] }),
    openDetail: ({ id }: { id: string }) => openStep(ctx, pluginDetailStep(id)),
    openImport: () => openImportStep({ ctx, pluginMarket }),
    copyVersions: (_input: unknown, self: ListSelf) =>
      copyToClipboard(ctx, self, diagnosticsOf(self.getState().market.list)),
  };
}

/** 「插件」页签起始那张卡：已安装和插件市场两页、顶上一条、提示。 */
export function pluginsListModelOf(pluginMarket: PluginMarketApi) {
  return defineModel({
    type: 'openatelier.settings/plugins-list',
    params: z.object({}),
    commands: LIST_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      let shown: ListSelf | undefined;
      const autoCheck = autoCheckerOf({ ctx, pluginMarket });
      const state: PluginsListState = {
        page: 'installed',
        installedFilters: DEFAULT_INSTALLED_FILTERS,
        marketFilters: DEFAULT_MARKET_FILTERS,
        disablingId: null,
        market: pluginMarket.view(),
        failure: null,
      };
      return {
        state,
        commands: listCommandsOf({ ctx, pluginMarket }),
        start: (self) => {
          shown = self;
          followMarket(pluginMarket, self, () => autoCheck(self));
          autoCheck(self);
        },
        activate: () => {
          if (shown !== undefined) {
            autoCheck(shown);
          }
        },
      };
    },
  });
}

/** 「插件」页签里每个插件都能搜到：名字，点了开到它的详情。 */
export function pluginSearchItems(market: PluginMarketView): readonly SettingsSearchItem[] {
  return (market.list?.plugins ?? []).map((plugin) => ({
    title: plugin.name,
    path: [pluginDetailStep(plugin.id)],
  }));
}

/** 详情卡显示什么：`id` 是哪个插件，卸载那一块、停用前那一块展没展开。 */
export interface PluginDetailState {
  readonly id: string;
  readonly market: PluginMarketView;
  readonly uninstall: DetailUninstallState;
  readonly isDisableOpen: boolean;
  readonly failure: PluginActionFailure | null;
}

const CLOSED_UNINSTALL: DetailUninstallState = {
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
    describe: '装这个插件，往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  update: {
    input: emptyInput,
    output: z.void(),
    describe: '更新这个插件，往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  reinstall: {
    input: emptyInput,
    output: z.void(),
    describe: '这个插件的文件被改过：从总清单重新装同一版，往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  rollback: {
    input: emptyInput,
    output: z.void(),
    describe: '回到上一个版本，往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  restoreBundled: {
    input: emptyInput,
    output: z.void(),
    describe: '装回软件自带的那一版（不用下载），往下开步骤卡',
    ...GESTURE,
    risk: 'privileged',
  },
  setEnabled: {
    input: z.object({ isEnabled: z.boolean() }),
    output: z.void(),
    describe: '启用或停用这个插件（停用前有影响先展开说）',
    ...GESTURE,
    risk: 'privileged',
  },
  confirmDisable: {
    input: emptyInput,
    output: z.void(),
    describe: '看过影响以后停用这个插件',
    ...GESTURE,
    risk: 'privileged',
  },
  cancelDisable: { input: emptyInput, output: z.void(), describe: '收起停用前那一块', ...OPEN },
  reload: {
    input: emptyInput,
    output: z.void(),
    describe: '重新加载这个插件',
    ...GESTURE,
    risk: 'safe',
  },
  openLog: { input: emptyInput, output: z.void(), describe: '往下开这个插件的日志', ...OPEN },
  runNoticeAction: {
    input: z.object({ key: z.string(), action: noticeActionSchema }),
    output: z.void(),
    describe: '点这个插件的一条提示的出路：看日志、重新加载、回到上一个版本',
    ...GESTURE,
    risk: 'privileged',
  },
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

function confirmUninstall({ ctx, pluginMarket }: MarketAccess, self: DetailSelf): Promise<void> {
  const { uninstall, market } = self.getState();
  const card = market.cards.find((each) => each.operationId === uninstall.operationId);
  if (card === undefined || uninstall.tracking === null) {
    return Promise.resolve();
  }
  const tracking: StepTracking = { ...uninstall.tracking, confirmed: confirmedTargetsOf(card, []) };
  self.setState({ ...self.getState(), uninstall: { ...uninstall, tracking } });
  return sendInGesture(ctx, self, {
    action: 'confirm',
    send: () =>
      callHost(pluginMarket, 'confirm', {
        cardId: card.id,
        unchecked: [],
        shouldTrashData: uninstall.shouldTrashData,
      }),
  });
}

// 卸载还没确认：卡上还在等确认，这时收起、关掉详情都要跟 host 说取消，不然这次操作一直挂着
function pendingUninstallOf(state: PluginDetailState): string | null {
  const { operationId, tracking } = state.uninstall;
  if (operationId === null || tracking === null) {
    return null;
  }
  return stepCardOf(tracking, state.market).canCancel ? operationId : null;
}

function cancelUninstall({ ctx, pluginMarket }: MarketAccess, self: DetailSelf): Promise<void> {
  const operationId = pendingUninstallOf(self.getState());
  self.setState({ ...self.getState(), uninstall: CLOSED_UNINSTALL });
  if (operationId === null) {
    return Promise.resolve();
  }
  return sendInGesture(ctx, self, {
    action: 'cancel',
    send: async () => callHost(pluginMarket, 'cancel', { operationId }),
  });
}

function startUninstall(
  { ctx, pluginMarket }: MarketAccess,
  self: DetailSelf,
  id: string,
): Promise<void> {
  const opened = { ...CLOSED_UNINSTALL, isOpen: true };
  self.setState({ ...self.getState(), uninstall: opened });
  return sendInGesture(ctx, self, {
    action: 'uninstall',
    send: async () => callHost(pluginMarket, 'uninstall', { id }),
    onDone: ({ operationId }) => {
      const tracking: StepTracking = {
        flow: 'uninstall',
        operationId,
        confirmed: null,
        isCanceled: false,
        retry: null,
      };
      self.setState({
        ...self.getState(),
        uninstall: { ...self.getState().uninstall, operationId, tracking },
      });
    },
  });
}

// 详情的开关：停用前有影响（画布上有它的卡、别的插件用着它）先展开说，点了「停用」才停
function setDetailEnabled(
  { ctx, pluginMarket }: MarketAccess,
  self: DetailSelf,
  isEnabled: boolean,
): Promise<void> {
  const { id, market } = self.getState();
  const plugin = market.list?.plugins.find((each) => each.id === id);
  const impact =
    plugin === undefined || market.list === undefined ? null : disableImpactOf(plugin, market.list);
  if (!isEnabled && impact !== null) {
    self.setState({ ...self.getState(), isDisableOpen: true });
    return Promise.resolve();
  }
  return setPluginEnabled({ ctx, pluginMarket }, self, { id, isEnabled });
}

// 详情里提示的出路：看日志、重新加载、回到上一个版本，文件被改过的修法（「看详情」已经在详情里了）
function runDetailNoticeAction(
  { ctx, pluginMarket }: MarketAccess,
  self: DetailSelf,
  request: { readonly key: string; readonly action: NoticeAction },
): Promise<void> {
  const { id, market } = self.getState();
  const notice =
    market.list === undefined
      ? undefined
      : noticesOf(market.list).find((each) => each.key === request.key);
  const isOffered = notice?.pluginId === id && notice.actions.includes(request.action);
  const runs: Partial<Record<NoticeAction, () => Promise<void>>> = {
    logs: () => openStep(ctx, logStep(id)),
    reload: () => reloadPlugin({ ctx, pluginMarket }, self, id),
    rollback: () => startFlow({ ctx, pluginMarket }, self, { action: 'rollback', ids: [id] }),
    update: () => startFlow({ ctx, pluginMarket }, self, { action: 'update', ids: [id] }),
    reinstall: () => startFlow({ ctx, pluginMarket }, self, { action: 'reinstall', ids: [id] }),
    import: () => openImportStep({ ctx, pluginMarket }),
  };
  const run = isOffered ? runs[request.action] : undefined;
  return run === undefined ? Promise.resolve() : run();
}

function detailCommandsOf({ ctx, pluginMarket }: MarketAccess, id: string) {
  return {
    // 搜索、别处打开到这个插件只是开到这张卡，卡里没有要亮一下的行
    reveal: () => undefined,
    install: (_input: unknown, self: DetailSelf) =>
      startFlow({ ctx, pluginMarket }, self, { action: 'install', ids: [id] }),
    update: (_input: unknown, self: DetailSelf) =>
      startFlow({ ctx, pluginMarket }, self, { action: 'update', ids: [id] }),
    reinstall: (_input: unknown, self: DetailSelf) =>
      startFlow({ ctx, pluginMarket }, self, { action: 'reinstall', ids: [id] }),
    rollback: (_input: unknown, self: DetailSelf) =>
      startFlow({ ctx, pluginMarket }, self, { action: 'rollback', ids: [id] }),
    restoreBundled: (_input: unknown, self: DetailSelf) =>
      startFlow({ ctx, pluginMarket }, self, { action: 'restore-bundled', ids: [id] }),
    setEnabled: ({ isEnabled }: { isEnabled: boolean }, self: DetailSelf) =>
      setDetailEnabled({ ctx, pluginMarket }, self, isEnabled),
    confirmDisable: (_input: unknown, self: DetailSelf) => {
      self.setState({ ...self.getState(), isDisableOpen: false });
      return setPluginEnabled({ ctx, pluginMarket }, self, { id, isEnabled: false });
    },
    cancelDisable: (_input: unknown, { getState, setState }: DetailSelf) =>
      setState({ ...getState(), isDisableOpen: false }),
    reload: (_input: unknown, self: DetailSelf) => reloadPlugin({ ctx, pluginMarket }, self, id),
    openLog: () => openStep(ctx, logStep(id)),
    runNoticeAction: (request: { key: string; action: NoticeAction }, self: DetailSelf) =>
      runDetailNoticeAction({ ctx, pluginMarket }, self, request),
    dismissNotice: ({ noticeId }: { noticeId: string }, self: DetailSelf) =>
      dismissNotice({ ctx, pluginMarket }, self, noticeId),
    startUninstall: (_input: unknown, self: DetailSelf) =>
      startUninstall({ ctx, pluginMarket }, self, id),
    setTrashData: (
      { shouldTrashData }: { shouldTrashData: boolean },
      { getState, setState }: DetailSelf,
    ) => setState({ ...getState(), uninstall: { ...getState().uninstall, shouldTrashData } }),
    confirmUninstall: (_input: unknown, self: DetailSelf) =>
      confirmUninstall({ ctx, pluginMarket }, self),
    cancelUninstall: (_input: unknown, self: DetailSelf) =>
      cancelUninstall({ ctx, pluginMarket }, self),
  };
}

/**
 * 卡关掉时还挂着、能取消的操作跟 host 说取消（定稿：离开这一层就是取消）。卡已经没了，没做成只能记日志。
 */
function cancelOnClose({ ctx, pluginMarket }: MarketAccess, operationId: string | null): void {
  if (operationId === null) {
    return;
  }
  const cancel = async (): Promise<unknown> => callHost(pluginMarket, 'cancel', { operationId });
  cancel().catch((error: unknown) => {
    // 卡已经关了，没处显示，只能记一条；host 的确认卡没有超时，这次操作要等 host 重启才收掉
    ctx.logger('settings').warn('关卡时取消插件操作没成', error);
  });
}

/** 一个插件的详情卡：版本、状态和出路、要求、能力、加了什么、谁在用它、卸载。 */
export function pluginDetailModelOf(pluginMarket: PluginMarketApi) {
  return defineModel({
    type: PLUGIN_DETAIL_KIND,
    params: detailParams,
    commands: DETAIL_COMMANDS,
    identity: (state: PluginDetailState) => ({ id: state.id }),
    create(ctx: Context, { id }: { id: string }) {
      let shown: DetailSelf | undefined;
      const state: PluginDetailState = {
        id,
        market: pluginMarket.view(),
        uninstall: CLOSED_UNINSTALL,
        isDisableOpen: false,
        failure: null,
      };
      return {
        state,
        commands: detailCommandsOf({ ctx, pluginMarket }, id),
        start: (self) => {
          shown = self;
          followMarket(pluginMarket, self);
        },
        dispose: () => {
          if (shown !== undefined) {
            cancelOnClose({ ctx, pluginMarket }, pendingUninstallOf(shown.getState()));
          }
        },
      };
    },
  });
}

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
  flow: z.enum(STEP_FLOWS),
  operationId: z.string().nullable(),
  retry: z
    .object({
      action: z.enum(RETRY_ACTIONS),
      ids: z.array(z.string()),
    })
    .nullable(),
  /** 导入：开卡时路径框里先放的（主机的「下载」目录，见 {@link openImportStep}）；没有就空着。 */
  startPath: z.string().optional(),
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
  retry: {
    input: emptyInput,
    output: z.void(),
    describe: '没做成以后再装、更新、退回一次',
    ...GESTURE,
    risk: 'privileged',
  },
  pickAgain: {
    input: emptyInput,
    output: z.void(),
    describe: '导入没做成以后换一个文件：回到选包那一步',
    ...OPEN,
  },
  openDetail: { input: idInput, output: z.void(), describe: '往下开这个插件的详情', ...OPEN },
} as const;

type StepSelf = CommandContext<PluginStepState>;

const PACKAGE_EXTENSION = '.oaplugin';
const SUGGESTION_LIMIT = 20;

/** 主机上照这几个字补全的路径：文件夹和 .oaplugin 包；连不上、出错就不给（路径框照样能手写）。 */
async function suggestionsFor(
  { ctx, pluginMarket }: MarketAccess,
  path: string,
): Promise<string[]> {
  const hosts = ctx.get('hosts');
  const { hostId } = pluginMarket.view();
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

function importNow({ ctx, pluginMarket }: MarketAccess, self: StepSelf): Promise<void> {
  const { path } = self.getState();
  const source = { kind: 'path', path: path.trim() } as const;
  return sendInGesture(ctx, self, {
    action: 'importLocal',
    send: async () => callHost(pluginMarket, 'importLocal', { source }),
    onDone: ({ operationId }) => {
      const { tracking } = self.getState();
      self.setState({ ...self.getState(), tracking: { ...tracking, operationId } });
    },
  });
}

function confirmStep({ ctx, pluginMarket }: MarketAccess, self: StepSelf): Promise<void> {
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
      callHost(pluginMarket, 'confirm', { cardId: card.id, unchecked: [...unchecked] }),
  });
}

function markCanceled(self: StepSelf): void {
  const { tracking } = self.getState();
  self.setState({ ...self.getState(), tracking: { ...tracking, isCanceled: true } });
}

// host 回了取消成功才写「已取消」：没成的（已经换上了、没连上）照列表接着显示，原因写在卡上
function cancelStep({ ctx, pluginMarket }: MarketAccess, self: StepSelf): Promise<void> {
  const { operationId } = self.getState().tracking;
  if (operationId === null) {
    // 还没发给 host（选包那一步）：没什么要撤的
    markCanceled(self);
    return Promise.resolve();
  }
  return sendInGesture(ctx, self, {
    action: 'cancel',
    send: async () => callHost(pluginMarket, 'cancel', { operationId }),
    onDone: () => markCanceled(self),
  });
}

// 没做成以后再发一次同样的装、更新、退回，跟着新的那次
function retryStep({ ctx, pluginMarket }: MarketAccess, self: StepSelf): Promise<void> {
  const { retry } = self.getState().tracking;
  if (retry === null) {
    return Promise.resolve();
  }
  return sendInGesture(ctx, self, {
    action: FLOW_ACTIONS[retry.action].method,
    send: async () => sendFlow(pluginMarket, retry),
    onDone: ({ operationId }) => {
      const { tracking } = self.getState();
      const next = { ...tracking, operationId, confirmed: null, isCanceled: false };
      self.setState({ ...self.getState(), tracking: next, unchecked: [] });
    },
  });
}

function stepCommandsOf({ ctx, pluginMarket }: MarketAccess) {
  return {
    reveal: () => undefined,
    setPath: async ({ path }: { path: string }, self: StepSelf) => {
      self.setState({ ...self.getState(), path });
      const suggestions = await suggestionsFor({ ctx, pluginMarket }, path);
      // 等补全的时候又改了字：这一份作废
      if (self.getState().path === path) {
        self.setState({ ...self.getState(), suggestions });
      }
    },
    importLocal: (_input: unknown, self: StepSelf) => importNow({ ctx, pluginMarket }, self),
    setChecked: (
      { id, isChecked }: { id: string; isChecked: boolean },
      { getState, setState }: StepSelf,
    ) => {
      const others = getState().unchecked.filter((each) => each !== id);
      setState({ ...getState(), unchecked: isChecked ? others : [...others, id] });
    },
    confirm: (_input: unknown, self: StepSelf) => confirmStep({ ctx, pluginMarket }, self),
    cancel: (_input: unknown, self: StepSelf) => cancelStep({ ctx, pluginMarket }, self),
    retry: (_input: unknown, self: StepSelf) => retryStep({ ctx, pluginMarket }, self),
    pickAgain: (_input: unknown, { getState, setState }: StepSelf) => {
      const tracking = { ...getState().tracking, operationId: null, confirmed: null };
      setState({ ...getState(), tracking, unchecked: [], failure: null });
    },
    openDetail: ({ id }: { id: string }) => openStep(ctx, pluginDetailStep(id)),
  };
}

// 步骤卡关掉时：这次操作还在能取消的那几步（下载、核对、等确认）就取消
function cancelableOperationOf(state: PluginStepState): string | null {
  return stepCardOf(state.tracking, state.market).canCancel ? state.tracking.operationId : null;
}

/** 一次装、更新、导入、退回的步骤卡。 */
export function pluginStepModelOf(pluginMarket: PluginMarketApi) {
  return defineModel({
    type: PLUGIN_STEP_KIND,
    params: stepParams,
    commands: STEP_COMMANDS,
    identity: (state: PluginStepState) => {
      const { flow, operationId, retry } = state.tracking;
      return {
        flow,
        operationId,
        retry: retry === null ? null : { action: retry.action, ids: [...retry.ids] },
      };
    },
    create(ctx: Context, params: z.output<typeof stepParams>) {
      let shown: StepSelf | undefined;
      const { startPath, ...tracked } = params;
      const state: PluginStepState = {
        tracking: { ...tracked, confirmed: null, isCanceled: false },
        market: pluginMarket.view(),
        path: startPath ?? '',
        suggestions: [],
        unchecked: [],
        failure: null,
      };
      return {
        state,
        commands: stepCommandsOf({ ctx, pluginMarket }),
        start: (self) => {
          shown = self;
          followMarket(pluginMarket, self);
        },
        dispose: () => {
          if (shown !== undefined) {
            cancelOnClose({ ctx, pluginMarket }, cancelableOperationOf(shown.getState()));
          }
        },
      };
    },
  });
}

/** 日志卡显示什么：读到的行，还没读回来是 null；读不出时是没做成的原因。 */
export interface PluginLogState {
  readonly id: string;
  readonly log: PluginLog | null;
  readonly failure: PluginActionFailure | null;
}

const logParams = z.object({ id: z.string() });

/** 一个插件的日志卡：host 日志里提到它的最近几行，「刷新」再读一次。 */
export function pluginLogModelOf(pluginMarket: PluginMarketApi) {
  return defineModel({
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
          send: async () => callHost(pluginMarket, 'readLog', { id }),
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
            return copyToClipboard(ctx, self, text);
          },
        },
        start: (self) => {
          void read(self);
        },
      };
    },
  });
}
