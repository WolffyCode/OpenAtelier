import {
  PLUGIN_DISABLED_REASONS,
  PLUGIN_PAGE_FILES,
  activationOf,
  pluginsContract,
  wireName,
  type ConfirmCard,
  type DisplayText,
  type MarketPlugin,
  type PluginKind,
  type PluginList,
  type PluginListChanges,
  type PluginListState,
  type Registrations,
  type RegistryEntry,
  type UiGroup,
} from '@openatelier/protocol';
import {
  testAvailablePlugin,
  testLatestPlugin,
  testMarketPlugin,
  testRegistrationsOf,
} from '@openatelier/protocol/testing';
import { PLUGIN_API_LEVELS, type AppInfo, type Context, type PluginPrefs } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import type { z } from 'zod';
import { createTestHosts, TEST_ENDPOINT, TEST_HOST_ID, type TestHosts } from '../hosts/testing.ts';
import type { HostsService } from '../hosts/hosts-service.ts';
import { startPagePlugins } from './page-plugins.ts';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import { createClientAppInfo } from './app-info.ts';
import { pluginMarketFacadeOf } from './kernel-facades.ts';
import { PluginMarketService } from './plugin-market-service.ts';
import { createClientRoot } from '../runtime/workbench-runtime.ts';
import { pluginFilesBase, pluginFileUrl } from './plugin-files-base.ts';
import type { PagePluginsParts } from './page-plugins.ts';
import { PluginTable } from './plugin-table.ts';
import type { PluginTestApis } from './plugin-test-apis.ts';
import { ShellServices } from './shell-services.ts';
import { WindowLayers } from './window-layers.ts';

/** 测试里要装的一个插件：id、种类（不写是个人插件）、要摸的内核登记表、静态登记的组件和卡片种类、入口。 */
export interface TestPluginSpec {
  readonly id: string;
  readonly kind?: PluginKind;
  /**
   * 第 2 版 ctx 里没有、只有内核测试摸的登记表（open 等）：测试工具把 `apply` 包进
   * `ctx.inject` 拿（需求 0252 出入）。第 2 版的成员由加载器替插件声明，不用写。
   */
  readonly inject?: readonly string[];
  readonly components?: readonly string[];
  readonly cardTypes?: Registrations['cardTypes'];
  /** 清单里往设置挂的页、子页、节（需求 0270）。 */
  readonly settingsTabs?: Registrations['settingsTabs'];
  /** 清单里写的 `requires`（需求 0269）：要用的服务，系统插件要用内核页面侧的门面时写。不写就是什么都不要。 */
  readonly requires?: RegistryEntry['page']['requires'];
  /** 有哪几部分，不写只有前端部分；写了 `host` 就是有后台部分，页面触发它时要请 host 带起来。 */
  readonly parts?: readonly ('page' | 'host')[];
  /** 第几代，不写是第 1 代：同一个插件换一代，测换代以后页面怎么跟。 */
  readonly generation?: number;
  readonly apply: (ctx: Context) => unknown;
}

/** 测试页面的源：测试插件的前端部分按它拼地址。 */
export const TEST_PAGE_ORIGIN = 'http://page.test';

/** 测试里用的 `ctx.app`：本机构建的写法，键盘按 Mac 认。 */
export const TEST_APP: AppInfo = createClientAppInfo({
  version: '0.0.0-alpha+test',
  keyboardPlatform: 'mac',
});

const TEST_VERSION = '0.0.0';
const TEST_GENERATION = 1;
const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const LIST_TOPIC = wireName(pluginsContract, 'list');
const REGISTRY_EPOCH = 'boot-1';
const REPORT_METHOD = wireName(pluginsContract, 'reportPageStart');

/** 照这个插件造一条注册表：只有前端部分，登记的组件就是 `components`。 */
export function testRegistryEntryOf(spec: TestPluginSpec): RegistryEntry {
  return {
    id: spec.id,
    version: TEST_VERSION,
    generation: spec.generation ?? TEST_GENERATION,
    kind: spec.kind ?? 'personal',
    origin: 'local',
    page: {
      parts: [...(spec.parts ?? ['page'])],
      registrations: testRegistrationsOf({
        components: (spec.components ?? []).map((type) => ({ type })),
        cardTypes: [...(spec.cardTypes ?? [])],
        settingsTabs: [...(spec.settingsTabs ?? [])],
      }),
      activation: activationOf(
        { kind: spec.kind === 'system' ? 'system' : undefined },
        { components: (spec.components ?? []).map((type) => ({ type })), extensions: {} },
      ),
      ...(spec.requires === undefined ? {} : { requires: spec.requires }),
      inject: [],
      imports: {},
    },
  };
}

// 加载器只替插件声明第 2 版 ctx 的成员；内核测试要摸的别的登记表在这一处经 cordis 的 inject 拿，加载器不碰（需求 0252 出入）
function testApplyOf(spec: TestPluginSpec): (ctx: Context) => unknown {
  const registries = spec.inject ?? [];
  if (registries.length === 0) {
    return spec.apply;
  }
  // 等里面那层 apply 跑完再算起好（它抛错也算这个插件起不来）：cordis 的 inject 回调在微任务里才跑
  return async (ctx) => {
    await ctx.inject([...registries], (inner) => spec.apply(inner));
  };
}

/**
 * 在一个没有工作台的根上提供页面上第 2 版前端 ctx 的内核成员（`app`、`components`、`cardTypes`），跟工作台起来时一样：
 * 加载器替插件声明了它们，缺一个插件就不起。回两个登记表。
 */
export function provideTestPageKernel(root: Context, pluginTable: PluginTable) {
  root.provide('app', TEST_APP);
  return {
    components: new ComponentRegistryService(root, pluginTable),
    cardTypes: new CardTypeRegistryService(root, pluginTable),
    shellServices: new ShellServices(root),
    // 测试里没有页面：焦点记成什么都不还
    windowLayers: new WindowLayers(root, () => () => undefined),
  };
}

/** 测试插件包里的一个前端文件在测试页面上的地址：跟加载器拼的是同一个；不给 `file` 是入口 `page.js`。 */
export function testPageFileUrl(
  entry: RegistryEntry,
  file: string = PLUGIN_PAGE_FILES.page,
): string {
  const base = pluginFilesBase(TEST_HOST_ID, {
    origin: TEST_PAGE_ORIGIN,
    localHostId: TEST_HOST_ID,
  });
  if (base === undefined) {
    throw new Error('测试 host 就是本机 host，拼得出地址');
  }
  return pluginFileUrl(base, entry, file);
}

/**
 * 假的样式表（需求 0269）：加载器的 `loadStyle` 换成它，记下此刻页面上有哪几份（按地址）；`failing` 里的地址载不进。
 */
export function recordingStyles() {
  const loaded: string[] = [];
  const failing = new Set<string>();
  const loadStyle = (url: string): Promise<() => void> => {
    if (failing.has(url)) {
      return Promise.reject(new Error(`样式表 ${url} 没载进来`));
    }
    loaded.push(url);
    return Promise.resolve(() => {
      loaded.splice(loaded.indexOf(url), 1);
    });
  };
  return { loadStyle, loaded: (): readonly string[] => [...loaded], failing };
}

/** 页面报给 host 的一次「起没起好」。 */
export type PageStartReport = z.output<typeof pluginsContract.methods.reportPageStart.input>;

/** 假的本机 host：握手时带一份空的注册表，测试用 {@link TestLocalHost.register}、`unregister` 改它。 */
export interface TestLocalHost {
  readonly hosts: HostsService;
  /** 假 host 那一头：看页面发来的请求、回复。 */
  readonly peer: TestHosts['peer'];
  /** 注册表里加上、换掉这几条（同 id 整条换掉，别的不动）。 */
  readonly register: (entries: readonly RegistryEntry[]) => void;
  /** 注册表里撤掉这几个插件。 */
  readonly unregister: (ids: readonly string[]) => void;
  /** 页面经 `reportPageStart` 报来的结果，按先后。 */
  readonly pageStarts: () => PageStartReport[];
  /** 插件列表（`list` 话题）换成这几个插件（需求 0255）：第一次是开场，之后推增量。 */
  readonly listPlugins: (plugins: readonly TestListedPlugin[]) => void;
}

/**
 * 测试插件列表里的一个插件：页签占位要的 id、名字、状态（见 protocol 的 `PLUGIN_LIST_STATES`）；`notInstalled` 给了就是这台
 * 主机没装的（卸载过没有、总清单里能不能装，需求 0260），不给是装着的。
 */
interface TestListedPlugin {
  readonly id: string;
  readonly name: DisplayText;
  readonly state: PluginListState;
  readonly notInstalled?: { readonly isUninstalled: boolean; readonly canInstall: boolean };
  /** 起不来被自动停用的（`state` 要是 `disabled`）。 */
  readonly isStoppedByProblem?: boolean;
  /** 不给是个人插件。 */
  readonly kind?: PluginKind;
}

const TEST_UNINSTALLED = { lastVersion: '0.1.0-beta', at: '2026-12-11T08:00:00.000Z' };

// 别的字段照 protocol 测试数据的默认，这里只填页签占位要的 id、名字、状态、装没装
function testMarketPluginOf(plugin: TestListedPlugin): MarketPlugin {
  const { notInstalled, isStoppedByProblem, kind = 'personal', ...listed } = plugin;
  const shared = {
    ...listed,
    categories: [],
    kind,
    activation: 'registered',
    isEnabled: plugin.state !== 'disabled',
    ...(isStoppedByProblem === true ? { disabledReason: PLUGIN_DISABLED_REASONS.problem } : {}),
  };
  if (notInstalled === undefined) {
    return testMarketPlugin(shared);
  }
  return testAvailablePlugin({
    ...shared,
    latest: notInstalled.canInstall ? testLatestPlugin() : null,
    ...(notInstalled.isUninstalled ? { uninstalled: TEST_UNINSTALLED } : {}),
  });
}

/** {@link createTestLocalHost} 的选项。 */
interface TestLocalHostOptions {
  /** 装在哪个根上；不给就建一个新的。 */
  readonly root?: RootContext;
  /** host 是不是安全模式起的，默认不是。 */
  readonly isSafeMode?: boolean;
  /** 握手时发的界面系统插件版本组（需求 0284）：系统插件要担角色（提供角色契约）时给；不给就没有版本组。 */
  readonly uiGroup?: UiGroup;
}

/** 建一台握过手、注册表是空的假本机 host，连着 `ctx.hosts`（本机那条）。 */
export function createTestLocalHost(options: TestLocalHostOptions = {}): TestLocalHost {
  const { hosts, peer } = createTestHosts({
    endpoint: { ...TEST_ENDPOINT, isLocal: true },
    ...(options.root === undefined ? {} : { root: options.root }),
  });
  peer.accept({
    plugins: [],
    pluginApi: PLUGIN_API_LEVELS,
    safeMode: options.isSafeMode ?? false,
    ...(options.uiGroup === undefined ? {} : { uiGroup: options.uiGroup }),
  });
  peer.open(REGISTRY_TOPIC, { data: [], epoch: REGISTRY_EPOCH, seq: 0 });
  let listSeq: number | undefined;
  const listPlugins = (plugins: readonly TestListedPlugin[]) => {
    const marketPlugins = plugins.map(testMarketPluginOf);
    if (listSeq === undefined) {
      const hostId = hosts.local()?.hostId ?? TEST_HOST_ID;
      const data = {
        hostId,
        app: { version: TEST_VERSION, pluginApi: PLUGIN_API_LEVELS },
        index: { fetchedAt: null, sequence: null, isChecking: false },
        source: 'github.com/WolffyCode/OpenAtelier',
        plugins: marketPlugins,
        notices: [],
      };
      peer.open(LIST_TOPIC, { data, epoch: REGISTRY_EPOCH, seq: 0 });
      listSeq = 0;
      return;
    }
    const data = { changed: marketPlugins, removed: [] };
    peer.event(LIST_TOPIC, { data, epoch: REGISTRY_EPOCH, prevSeq: listSeq, seq: listSeq + 1 });
    listSeq += 1;
  };
  let seq = 0;
  const push = (data: { changed: readonly RegistryEntry[]; removed: readonly string[] }) => {
    peer.event(REGISTRY_TOPIC, { data, epoch: REGISTRY_EPOCH, prevSeq: seq, seq: seq + 1 });
    seq += 1;
  };
  return {
    hosts,
    peer,
    register: (entries) => push({ changed: entries, removed: [] }),
    listPlugins,
    unregister: (ids) => push({ changed: [], removed: ids }),
    pageStarts: () =>
      peer
        .requests(REPORT_METHOD)
        .map(({ input }) => pluginsContract.methods.reportPageStart.input.parse(input)),
  };
}

/**
 * 界面插件版本组要入口给的那几样，做的事记成一行行字给测试看（需求 0265）：提示、整页重载、交给安全模式页、让主进程等第一帧、
 * 收到第一帧。`page.isHidden` 改它就是窗口看不见。
 */
export function recordingUiGroup() {
  const events: string[] = [];
  const page = { isHidden: false };
  const parts: PagePluginsParts['uiGroup'] = {
    notify: ({ role, kind }) => events.push(`notify ${role} ${kind}`),
    reloadPage: () => events.push('reload'),
    onCanvasUnavailable: () => events.push('canvas unavailable'),
    isPageHidden: () => page.isHidden,
    hasLocalHost: false,
    firstFrames: {
      awaitCanvasFirstFrame: () => events.push('await first frame'),
      reportCanvasFirstFrame: () => events.push('first frame'),
    },
  };
  return { events, page, parts };
}

/** {@link createTestPageLoader} 要的：装在哪个根上、插件表、连着的假本机 host；给了测试接口表插件就有 `ctx.testing`。 */
interface TestPageLoaderParts {
  readonly root: Context;
  readonly pluginTable: PluginTable;
  readonly host: TestLocalHost;
  readonly testing?: PluginTestApis;
}

/**
 * 内存里的本机偏好（`ctx.prefs`，需求 0281）：按插件 id 分，插件每起一次读的是那一刻记着的；同一个测试页面里重起插件照样读得到。
 */
export function memoryPrefs(): (pluginId: string) => PluginPrefs {
  const stored = new Map<string, Record<string, unknown>>();
  return (pluginId) => {
    const own = stored.get(pluginId) ?? {};
    stored.set(pluginId, own);
    return {
      initial: { ...own },
      set: (key, value) => {
        own[key] = value;
      },
    };
  };
}

/**
 * 在 `root` 上起页面的插件加载器和触发器，连着假本机 host。装一个测试插件就是让假 host 的注册表里多一条、再触发它，加载器照常
 * 按地址 import（测试的 import 查表、都取得到），跟页面同一条路；回来的函数把它从注册表撤掉、等页面把它的前端部分停完。
 */
export function createTestPageLoader(parts: TestPageLoaderParts) {
  const modules = new Map<string, unknown>();
  const importModule = (url: string): Promise<unknown> =>
    modules.has(url)
      ? Promise.resolve(modules.get(url))
      : Promise.reject(new Error(`测试页面上没有 ${url}`));
  const uiGroup = recordingUiGroup();
  const { activator, uiRoles } = startPagePlugins(parts.root, {
    pluginTable: parts.pluginTable,
    importModule,
    isReachable: (url) => Promise.resolve(modules.has(url)),
    loadStyle: recordingStyles().loadStyle,
    afterDelay: () => () => undefined,
    origin: TEST_PAGE_ORIGIN,
    isUserGesture: () => false,
    uiGroup: uiGroup.parts,
    prefsOf: memoryPrefs(),
    ...(parts.testing === undefined ? {} : { testing: parts.testing }),
  });
  // 放进假 host 的注册表，页面上备好它的前端部分；不触发
  const place = async (spec: TestPluginSpec): Promise<void> => {
    const entry = testRegistryEntryOf(spec);
    modules.set(testPageFileUrl(entry), { apply: testApplyOf(spec) });
    parts.host.register([entry]);
    await activator.whenSettled();
  };
  const install = async (spec: TestPluginSpec): Promise<() => Promise<void>> => {
    await place(spec);
    await activator.activate(spec.id);
    return async () => {
      parts.host.unregister([spec.id]);
      await activator.whenSettled();
    };
  };
  return { activator, uiRoles, place, install, uiGroupEvents: uiGroup.events, page: uiGroup.page };
}

/**
 * 一个只有身份表、第 2 版前端 ctx 的内核成员和加载器的根上下文，加载器连着一台假本机 host：别的登记表由调用方建，构造时把
 * `pluginTable` 交给它们。
 */
export function createTestPlugins() {
  const root = new RootContext();
  const pluginTable = new PluginTable();
  const kernel = provideTestPageKernel(root, pluginTable);
  const host = createTestLocalHost({ root });
  return {
    root,
    pluginTable,
    host,
    ...kernel,
    ...createTestPageLoader({ root, pluginTable, host }),
  };
}

/**
 * 不经注册表、直接在 `root` 上起一个测试插件，身份照页面加载器的做法挂在外层 fiber 上；回 `apply` 拿到的上下文。
 * 只看「按插件身份核什么」的测试用（配置、状态的权限），加载器本身由 page-loader.test.ts 管。
 */
export function startTestPlugin(
  root: Context,
  pluginTable: PluginTable,
  spec: TestPluginSpec,
): Promise<Context> {
  const started = Promise.withResolvers<Context>();
  root.plugin({
    name: spec.id,
    apply(outer: Context) {
      pluginTable.attach(outer.fiber, {
        id: spec.id,
        kind: spec.kind ?? 'personal',
        version: TEST_VERSION,
        components: [...(spec.components ?? [])],
        cardTypes: (spec.cardTypes ?? []).map(({ id }) => id),
      });
      outer.plugin({
        inject: [...(spec.inject ?? [])],
        apply(ctx: Context) {
          started.resolve(ctx);
          return spec.apply(ctx);
        },
      });
    },
  });
  return started.promise;
}

const CARDS_TOPIC = wireName(pluginsContract, 'confirmCards');
const TOPIC_EPOCH = 'boot-test';
const SUBSCRIBE_TURNS = 1000;

// 插件市场服务连上本机 host 以后才订话题（假 host 全在微任务里走）：等它订上再推开场
async function untilSubscribed(local: TestLocalHost, topic: string): Promise<void> {
  for (let turn = 0; turn < SUBSCRIBE_TURNS; turn += 1) {
    if (local.peer.subscriptions(topic).length > 0) {
      return;
    }
    await Promise.resolve();
  }
  throw new Error(`等不到订 ${topic}`);
}

/**
 * 连着假本机 host 的真插件市场服务（设置的「界面插件」页、安全模式页的测试用，需求 0283 从设置的测试帮手挪来）：开场推
 * `list`、`confirmCards` 两份，`pushList` 再推一份列表增量；`facade` 是接在它上面的内核插件表门面；`peer` 是假 host 那一头，
 * 看调了什么方法、回它。
 */
export async function connectedPluginMarket(
  list: PluginList,
  cards: readonly ConfirmCard[] = [],
  options: { readonly isUserGesture?: () => boolean } = {},
) {
  const root = createClientRoot();
  const local = createTestLocalHost({ root });
  const market = new PluginMarketService(root, {
    isUserGesture: options.isUserGesture ?? (() => true),
  });
  await untilSubscribed(local, CARDS_TOPIC);
  local.peer.open(LIST_TOPIC, { data: list, epoch: TOPIC_EPOCH, seq: 0 });
  local.peer.open(CARDS_TOPIC, { data: cards, epoch: TOPIC_EPOCH, seq: 0 });
  let seq = 0;
  const pushList = (changes: PluginListChanges): void => {
    local.peer.event(LIST_TOPIC, { data: changes, epoch: TOPIC_EPOCH, prevSeq: seq, seq: seq + 1 });
    seq += 1;
  };
  const facade = pluginMarketFacadeOf({ market: () => market, pluginTable: new PluginTable() });
  return { market, facade, hosts: local.hosts, peer: local.peer, pushList };
}
