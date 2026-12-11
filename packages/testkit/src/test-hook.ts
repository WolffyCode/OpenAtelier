import type {
  CanvasListState,
  CanvasState,
  CanvasView,
  JumpFeatureState,
  PersistenceStatus,
  QuarantineRecord,
  StorageFailureKind,
  StoredSnapshot,
  TabContent,
  TabNotice,
} from '@openatelier/client-core';
import type {
  CardId,
  FilePicker,
  HostConnectionInfo,
  HostEndpoint,
  InstalledPlugin,
  SharedModuleName,
  TabId,
} from '@openatelier/sdk';

/** 页签内容的样子：状态、模型状态、是不是活动的、页签上的小提示。 */
export interface TestTabSnapshot {
  readonly status: TabContent['status'];
  readonly state: unknown;
  readonly isActive: boolean;
  readonly notice: TabNotice | undefined;
}

/** 测试钩子里管存储的那几样：读真实内容、写成要的样子、注入失败。 */
export interface TestStorageHook {
  /** 存储会话现在的状况：能编辑还是只读、写入有没有问题。 */
  status(): PersistenceStatus;
  /** 把还没写的布局和内容马上写掉，等写进去。 */
  flush(): Promise<void>;
  /** 存储里此刻的原始内容，连同隔离表。 */
  dump(): Promise<StoredSnapshot & { readonly quarantine: QuarantineRecord[] }>;
  /** 不经核对把三张表整个换成 `snapshot`（隔离表不动）；之后刷新页面，页面按它启动。 */
  seed(snapshot: StoredSnapshot): Promise<void>;
  /** 接下来 `count` 次写都按 `kind` 失败。 */
  failWrites(kind: StorageFailureKind, count: number): void;
  /** 把数据库版本加一，模拟更新的版本升级了数据库。 */
  bumpVersion(): Promise<void>;
}

/** 测试钩子里管 host 连接的那几样：端到端测试经它把 testkit 起的 host 接进页面。 */
export interface TestHostsHook {
  /** 登记一台 host，跟入口登记走同一条路（`ctx.hosts.add`）。 */
  add(endpoint: HostEndpoint): void;
  /** 所有连接此刻的样子。 */
  list(): HostConnectionInfo[];
}

/** 测试钩子里管插件弹层的那几样：没有界面也能驱动开着的弹层（需求 0035）。 */
export interface TestOverlaysHook {
  /** 开着的弹层：弹层 id 和它模型的状态；没有开着的、或者模型还在建时是 `undefined`。 */
  current(): { readonly id: string; readonly state: unknown } | undefined;
  /**
   * 按名字调开着的弹层的模型命令；输入由命令的 schema 校验。
   * @throws（Promise 失败）没有开着的弹层、命令失败时
   */
  dispatch(command: string, input: unknown): Promise<unknown>;
}

/**
 * 列出页面上的插件和状态（`ctx.installedPlugins`，需求 0106）。
 * 启用、停用经本机 host 的 `plugins.setEnabled`，跟用户点开关一样（需求 0111）。
 */
export interface TestPluginsHook {
  list(): readonly InstalledPlugin[];
}

/**
 * 测试钩子：只在开发模式和测试构建里挂在页面的 `globalThis.openatelierTest` 上，端到端测试经它
 * 直接调模型命令、读模型状态，再从界面核对结果。正式构建里没有它。
 */
export interface TestHook {
  /** 画布列表模型的状态。 */
  canvasList(): CanvasListState;
  /** 某张画布（默认当前画布）的模型状态；没打开时是 `undefined`。 */
  canvas(canvasId?: string): CanvasState | undefined;
  /**
   * 某张画布（默认当前画布）上每个页签的每种场景现在怎么跳、开到哪张卡，跟联动设置读的是同一份
   * （`jumpFeaturesOf`，需求 0150）；没打开时是 `undefined`。
   */
  jumpFeatures(canvasId?: string): JumpFeatureState[] | undefined;
  /** 按名字调画布列表模型的命令；输入由命令的 schema 校验。 */
  dispatchCanvasList(command: string, input: unknown): Promise<unknown>;
  /** 按名字调某张画布（默认当前画布）的模型命令。 */
  dispatchCanvas(command: string, input: unknown, canvasId?: string): Promise<unknown>;
  /** 用卡片类型在当前画布上新建一张卡；给了 `at`（世界坐标）左上角就放在那里，被占了在附近找空位。 */
  createCard(
    cardTypeId: string,
    at?: { x: number; y: number },
  ): Promise<{ cardId: CardId; tabId: TabId }>;
  /**
   * 当前画布此刻看到的样子（需求 0186）：视口在世界里是哪一块、一格多大。直接调画布模型的 `createCard`、`openFromTab`
   * 这类要 `view` 的命令时用它。
   */
  canvasView(): CanvasView;
  /** 页签的内容；页签不在任何已打开的画布上时是 `undefined`。 */
  tab(tabId: string): TestTabSnapshot | undefined;
  /** 按名字调页签模型的命令。 */
  dispatchTab(tabId: string, command: string, input: unknown): Promise<unknown>;
  /** 工作台日志里的错误。 */
  errors(): string[];
  /** 工作台日志里的警告（比如修了哪些坏数据）。 */
  warnings(): string[];
  readonly storage: TestStorageHook;
  readonly hosts: TestHostsHook;
  readonly overlays: TestOverlaysHook;
  readonly plugins: TestPluginsHook;
  /** 起文件选择器，跟别的插件调 `ctx.filePicker.pick` 走同一条路；用 `overlays` 驱动它。 */
  readonly filePicker: FilePicker;
  /**
   * 页面自己的代码 import 到的共享模块，按模块名（需求 0237）：端到端拿它跟运行时经 import map import 的比，看插件拿到的是不是
   * 页面这一份。
   */
  readonly sharedModules: Readonly<Record<SharedModuleName, object>>;
}

declare global {
  // 页面和端到端测试都经 globalThis 找它；测试代码没有 DOM 的类型，不能写 window
  var openatelierTest: TestHook | undefined;
}
