import {
  APP_UPDATE_NOT_CONNECTED,
  hostIdSchema,
  PLUGIN_MARKET_NOT_CONNECTED,
  RemoteError,
  type AppUpdateApi,
  type AppUpdateState,
  type AppUpdateView,
  type HostOverview,
  type HostsApi,
  type CatalogedShortcut,
  type PluginMarketApi,
  type ShortcutCatalog,
  type ShortcutGroup,
} from '@openatelier/sdk';
import { createMemoryConfig, createTestAppearance } from '@openatelier/testkit';
import { vi } from 'vitest';

// 只给这个插件自己的模型测试用

/** 能换内容的快捷键清单：`change` 跟装上、卸掉插件一样。 */
export function fakeCatalog(initial: readonly ShortcutGroup[]) {
  let groups = initial;
  const listeners = new Set<() => void>();
  const catalog: ShortcutCatalog = {
    list: () => groups,
    // 设置的模型只读清单，不登记
    register: () => {
      throw new Error('设置的模型测试不登记全局快捷键');
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const change = (next: readonly ShortcutGroup[]): void => {
    groups = next;
    listeners.forEach((listener) => listener());
  };
  return { catalog, change, listenerCount: () => listeners.size };
}

/** 测试用的快捷键，照真实的声明写：外壳的按它声明的层，agent对话树的在内容层，文件选择器的在弹层层。 */
export const SAMPLE_SHORTCUTS = {
  searchSettings: {
    id: 'shell:searchSettings',
    title: '在设置里搜索',
    keys: ['Meta+F'],
    layer: 'global',
  },
  newCardRight: {
    id: 'shell:newCardRight',
    title: '在右边插一张卡',
    keys: ['Meta+D'],
    layer: 'global',
  },
  nextCard: { id: 'shell:nextCard', title: '下一张卡', keys: ['Meta+]'], layer: 'global' },
  closeTab: { id: 'shell:closeTab', title: '关页签', keys: ['Meta+W'], layer: 'card' },
  toggleFullScreen: {
    id: 'shell:toggleFullScreen',
    title: '全屏',
    keys: ['Meta+Enter', 'Meta+Ctrl+F'],
    layer: 'global',
    isCaughtByWindow: true,
  },
  treeSearch: {
    id: 'openatelier.agent-tree/tree:search',
    title: '搜索',
    keys: ['Mod+F'],
    layer: 'content',
  },
  treeArchive: {
    id: 'openatelier.agent-tree/tree:archive',
    title: '归档',
    keys: ['Mod+Backspace'],
    layer: 'content',
  },
  boardSearch: {
    id: 'alice.req-board/board:search',
    title: '搜索',
    keys: ['Mod+F'],
    layer: 'content',
  },
} as const satisfies Record<string, CatalogedShortcut>;

/** 外壳那一处，放这几条。 */
export function shellGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return { owner: 'shell', title: '外壳', source: 'shell', shortcuts };
}

/** agent对话树那一处（组件），放这几条。 */
export function treeGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return {
    owner: 'openatelier.agent-tree/tree',
    title: 'agent对话树',
    source: 'component',
    shortcuts,
  };
}

/** 另一个组件（看板）那一处，放这几条：测两个组件用同一个键互不相干。 */
export function boardGroupOf(shortcuts: readonly CatalogedShortcut[]): ShortcutGroup {
  return {
    owner: 'alice.req-board/board',
    title: '看板',
    source: 'component',
    shortcuts,
  };
}

// 没连上本机 host 时的插件表：没有列表，发操作回 UNAVAILABLE
function notConnectedMarket(): PluginMarketApi {
  return {
    view: () => PLUGIN_MARKET_NOT_CONNECTED,
    subscribe: () => () => undefined,
    settingsTabs: () => [],
    call: () => Promise.reject(new RemoteError({ code: 'UNAVAILABLE', message: '没有插件市场' })),
  };
}

/** 一台主机都没连过的主机门面。 */
const NO_HOSTS: HostsApi = {
  localId: () => null,
  hostIds: () => [],
  state: () => undefined,
  subscribe: () => () => undefined,
  overview: () => undefined,
  canRevealDataDirectory: () => false,
  revealDataDirectory: () => {
    throw new RemoteError({ code: 'UNAVAILABLE', message: '没有主机' });
  },
};

const TEST_LOCAL_HOST_ID = hostIdSchema.parse('host-local');

/** 连着一台本机主机的主机门面：握手报的概览照给的写（需求 0299：「关于」读本机还认的最老一级）。 */
export function connectedHosts(overview: HostOverview): HostsApi {
  return {
    ...NO_HOSTS,
    localId: () => TEST_LOCAL_HOST_ID,
    hostIds: () => [TEST_LOCAL_HOST_ID],
    state: (hostId) => (hostId === TEST_LOCAL_HOST_ID ? 'online' : undefined),
    overview: (hostId) => (hostId === TEST_LOCAL_HOST_ID ? overview : undefined),
  };
}

/**
 * 只看模型定义（命令的风险、params 怎么核）、不建实例的测试用的门面（需求 0283）：没连上的插件表、空的命令清单、默认配置下的外观。
 */
export function stubLinks() {
  return {
    pluginMarket: notConnectedMarket(),
    shortcuts: fakeCatalog([]).catalog,
    appearance: createTestAppearance({ config: createMemoryConfig() }).api,
    appUpdate: fakeAppUpdate().api,
    back: () => undefined,
    hosts: NO_HOSTS,
    open: () => Promise.resolve(),
  };
}

/**
 * 假的软件更新门面（需求 0288）：状态由用例 `show` 进去（提醒和画布会不会清空照给的写），方法都记下调用；`canInstall` 为假时当
 * 浏览器页面。
 */
export function fakeAppUpdate(options: { readonly canInstall?: boolean } = {}) {
  let view: AppUpdateView = APP_UPDATE_NOT_CONNECTED;
  const listeners = new Set<() => void>();
  const api = {
    view: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check: vi.fn<AppUpdateApi['check']>(() => Promise.resolve()),
    download: vi.fn<AppUpdateApi['download']>(() => Promise.resolve()),
    cancelDownload: vi.fn<AppUpdateApi['cancelDownload']>(() => Promise.resolve()),
    retry: vi.fn<AppUpdateApi['retry']>(() => Promise.resolve()),
    skip: vi.fn<AppUpdateApi['skip']>(() => Promise.resolve()),
    dismiss: vi.fn<AppUpdateApi['dismiss']>(() => Promise.resolve()),
    canInstall: () => options.canInstall ?? true,
    install: vi.fn<AppUpdateApi['install']>(() => Promise.resolve(undefined)),
    swapBack: vi.fn<AppUpdateApi['swapBack']>(() => Promise.resolve(undefined)),
    revealApp: vi.fn<AppUpdateApi['revealApp']>(),
    openReleasesPage: vi.fn<AppUpdateApi['openReleasesPage']>(),
  } satisfies AppUpdateApi;
  return {
    api,
    show: (state: AppUpdateState, overrides: Partial<AppUpdateView> = {}) => {
      view = {
        state,
        signal: 'info',
        isCanvasClearedByInstall: false,
        isCanvasClearedBySwapBack: false,
        ...overrides,
      };
      listeners.forEach((listener) => listener());
    },
  };
}
