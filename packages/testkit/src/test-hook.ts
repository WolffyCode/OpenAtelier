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
  HostConnectionInfo,
  HostEndpoint,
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
  /** 不经核对把 `meta` 和全部记录整个换成 `snapshot`（隔离表不动）；之后刷新页面，页面按它启动。 */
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
  /**
   * 用卡片类型在当前画布上新建一张卡；给了 `at`（世界坐标）左上角就放在那里，被占了在附近找空位。等内容的模型建好（插件要先起的
   * 等它起好）才回；建不起来的照样回，页签上是对应的占位。
   */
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
  /**
   * 页面自己的代码 import 到的共享模块，按模块名（需求 0237）：端到端拿它跟运行时经 import map import 的比，看插件拿到的是不是
   * 页面这一份。
   */
  readonly sharedModules: Readonly<Record<SharedModuleName, object>>;
  /**
   * 插件经 `ctx.testing.expose` 交的测试接口，按插件 id（需求 0284）：每次读都是此刻交着的那几份；接口长什么样由插件自己定，
   * 测试 `import type` 它的类型。
   */
  readonly plugins: Readonly<Record<string, object>>;
}

declare global {
  // 页面和端到端测试都经 globalThis 找它；测试代码没有 DOM 的类型，不能写 window
  var openatelierTest: TestHook | undefined;
}
