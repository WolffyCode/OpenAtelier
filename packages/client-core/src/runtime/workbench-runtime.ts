import {
  createModelInstance,
  isSettingsOpenNow,
  settingsEntryContract,
  subscribeSettingsOpen,
  type ModelInstanceOf,
  type PageFacade,
  type SettingsEntryApi,
  createChangeNotifier,
} from '@openatelier/sdk';
import type {
  AppearanceService,
  AppInfo,
  ConfigStore,
  CanvasId,
  CardId,
  ComponentRelease,
  HostConnections,
  MountedComponent,
  StartupCanvas,
  TabId,
} from '@openatelier/sdk';
import { Context } from 'cordis';
import type { AppUpdateEntry } from '../app-update/app-update-service.ts';
import { BUILT_IN_THEMES } from '../appearance/built-in-themes.ts';
import {
  canvasViewOf,
  cellSizeOf,
  DEFAULT_AREA,
  HOME_CAMERA,
  type AreaSize,
  type Camera,
  type CanvasView,
  type CellSize,
  type WorldPoint,
} from '../layout/world.ts';
import type { BesideCard } from '../models/canvas-commands.ts';
import { canvasListModel, type CanvasListState } from '../models/canvas-list-model.ts';
import { canvasModel } from '../models/canvas-model.ts';
import { BLANK_CARD_SIZE, type ContentTabState, type TabState } from '../models/canvas-state.ts';
import type { PluginMarketService } from '../plugins/plugin-market-service.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';
import { ShellServices } from '../plugins/shell-services.ts';
import { NO_UI_ROLES_STARTING, type UiRoleStates } from '../plugins/ui-group.ts';
import { WindowLayers, type CaptureFocus } from '../plugins/window-layers.ts';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import { ThemeRegistryService } from '../registries/theme-registry.ts';
import { ShortcutCatalogService } from '../shortcuts/shortcut-catalog.ts';
import { CanvasPersistence } from '../canvas-storage/canvas-persistence.ts';
import { CANVAS_PARTITION, type ReloadScope } from '../canvas-storage/canvas-records.ts';
import type { StoragePlatform } from '../storage/platform.ts';
import { StorageSession } from '../storage/storage-session.ts';
import { tabsThatShouldBeActive, type CanvasEntry } from './canvas-entry.ts';
import { ComponentHost, type ComponentStorage } from './component-host.ts';
import { OpenRouter, type FocusEvent, type OpenEvent } from './open-router.ts';
import { OpenRequestService } from './open-service.ts';

/** {@link startWorkbench} 的参数。 */
export interface WorkbenchOptions {
  /** 工作台挂在哪个 cordis 根上下文上；插件也装在这个根上。用 {@link createClientRoot} 建。 */
  readonly root: Context;
  /** 第一次打开时那张空画布的名字和图标（名字按界面语言给）。 */
  readonly firstCanvas: { readonly name: string; readonly icon: string };
  /** 画布记录读不出来、连名字和图标也认不出来时，画布列表里用的名字和图标。 */
  readonly unreadableCanvas: { readonly name: string; readonly icon: string };
  /** 存储、编辑锁、调度、页面生命周期：每个有界面的入口都必须提供。 */
  readonly platform: StoragePlatform;
  /** 软件自己的信息：插件经 `ctx.app` 拿，完整版本号也记进隔离表（需求 0106）。 */
  readonly app: AppInfo;
  /** 跟配置、状态服务共用的身份表，由入口创建并显式传入。 */
  readonly pluginTable: PluginTable;
  /** 打开时显示哪张画布（需求 0052）；不给就是上次的那张。 */
  readonly startupCanvas?: StartupCanvas | undefined;
  /**
   * 此刻是不是在用户亲手的一次点击、按键里（最近 1 秒内，打字不算）：打开请求进来时问它，是的话镜头跟过去，
   * 不是的话镜头不动、画布边上出提示（需求 0190）。由有界面的入口按真实输入记；不给（无头客户端）就一律当不是。
   */
  readonly isUserGesture?: (() => boolean) | undefined;
  /**
   * 记下此刻的焦点、回还焦点的函数（需求 0265）：整窗面板层挂上那一刻记，撤掉以后还。由有界面的入口按页面的焦点给；不给
   * （无头客户端）就不记。
   */
  readonly captureFocus?: CaptureFocus | undefined;
  /**
   * 版本组里各角色还在不在起（需求 0269，`startPagePlugins` 回的）：设置入口没有提供方、设置还在起时，点齿轮、按 ⌘, 先等它。
   * 不给（无头客户端、内核自己的测试）就当哪个角色都不在起。
   */
  readonly uiRoles?: UiRoleStates | undefined;
  /**
   * 软件更新入口（需求 0227、0291）：浮岛的更新面板和页面侧门面 `openatelier.shell/client-app-update` 都读这一份。由有界面的入口
   * 跟着本机 host 建；不给（无头客户端、没有本机 host 的测试）就没有软件更新。
   */
  readonly appUpdate?: AppUpdateEntry | undefined;
  /**
   * 在访达里显示本机 host 的数据目录（需求 0288）：Mac 客户端主进程做，显示哪个由它定；主机门面按它做。不给（浏览器页面、测试）就
   * 没有这个按钮。
   */
  readonly revealLocalDataDirectory?: (() => void) | undefined;
}

/** 新建空白卡片的参数。 */
export interface CreateBlankCardInput {
  readonly canvasId: CanvasId;
  /** 右键点的地方（世界坐标）；没有就在眼前找空位。 */
  readonly at?: WorldPoint | undefined;
  /** 放在一张卡的右边或下面（快捷键 ⌘D、⇧⌘D，需求 0025）；给了就不看 `at`。 */
  readonly beside?: BesideCard | undefined;
}

/** 把空白页签换成某种卡片的参数。 */
export interface FillBlankTabInput {
  readonly canvasId: CanvasId;
  readonly tabId: TabId;
  readonly cardTypeId: string;
}

const BLANK_TAB = { kind: 'blank' } as const;

// 没有页面（无头客户端）：不记焦点、也不还
const NO_FOCUS: CaptureFocus = () => () => undefined;

function listAtStartup(
  stored: CanvasListState,
  startupCanvas: StartupCanvas | undefined,
): CanvasListState {
  const [firstCanvas] = stored.canvases;
  if (startupCanvas !== 'first-canvas' || firstCanvas === undefined) {
    return stored;
  }
  return { ...stored, activeCanvasId: firstCanvas.id };
}

// 只有内容页签有模型；空白页签没有，运行时不为它记任何东西
function contentTabsOn(entry: CanvasEntry): ContentTabState[] {
  const tabs = entry.model?.getState().cards.flatMap((card) => card.tabs) ?? [];
  return tabs.filter((tab: TabState): tab is ContentTabState => tab.kind === 'content');
}

/** 运行时建好以后交给构造函数的几样。 */
interface RuntimeParts {
  readonly pluginTable: PluginTable;
  readonly canvasList: ModelInstanceOf<typeof canvasListModel>;
  readonly storage: StorageSession;
  readonly persistence: CanvasPersistence;
  readonly app: AppInfo;
  readonly isUserGesture: () => boolean;
  readonly captureFocus: CaptureFocus;
  readonly uiRoles: UiRoleStates;
  readonly appUpdate: AppUpdateEntry | undefined;
  readonly revealLocalDataDirectory: (() => void) | undefined;
}

/**
 * 工作台运行时：画布列表模型、按需打开的画布模型，以及组件和卡片类型的登记表。页签切成两半（需求 0273）：页签的位置在
 * 画布状态里，模型实例由内核的组件宿主按页签 id 建；打开的画布按它的状态给每个内容页签挂一份，页签换卡时模型不变，
 * 删画布时逐个撤掉。
 */
export class WorkbenchRuntime {
  /** 框架内部共用的插件归属表；配置、状态服务通过 identityOf 识别调用方。 */
  readonly pluginTable: PluginTable;
  readonly components: ComponentRegistryService;
  readonly cardTypes: CardTypeRegistryService;
  /** 快捷键清单 `ctx.shortcuts`。 */
  readonly shortcuts: ShortcutCatalogService;
  /** 主题 `ctx.themes`：外壳自带的两套在这里登记，插件的主题也登记在这里（需求 0103）。 */
  readonly themes: ThemeRegistryService;
  /** 内核页面侧服务的提供方表 `ctx.shellServices`（需求 0264）：工作台挂实现，壳子和插件按契约拿门面。 */
  readonly shellServices: ShellServices;
  /** 内核窗口上的三层 `ctx.windowLayers`（需求 0265）：界面系统插件经 `ctx.layers` 往上挂根，工作台画。 */
  readonly windowLayers: WindowLayers;
  /** 内核的组件宿主（需求 0264、0273）：页签、设置里的卡的模型都由它建、撤，`ctx.open` 按它找挂模型的一方。 */
  readonly componentHost: ComponentHost;
  readonly canvasList: ModelInstanceOf<typeof canvasListModel>;
  /** 内核的存储会话（需求 0281）：能编辑还是只读、写入有没有问题、「在这里编辑」。 */
  readonly storage: StorageSession;
  /** 画布在存储里的那一半（需求 0281）：画布的布局、页签内容和页签上的提示，经画布分区读写。 */
  readonly persistence: CanvasPersistence;
  /** 入口交来的软件更新（需求 0291）；没有本机 host 的场合没有。 */
  readonly appUpdate: AppUpdateEntry | undefined;
  /** 入口交来的「在访达里显示本机 host 的数据目录」（需求 0288）；只有 Mac 客户端有。 */
  readonly revealLocalDataDirectory: (() => void) | undefined;
  private readonly context: Context;
  private readonly entries = new Map<CanvasId, CanvasEntry>();
  private readonly changes = createChangeNotifier();
  private readonly router: OpenRouter;
  private readonly openService: OpenRequestService;
  /** 界面最近一次报告的画布区大小。 */
  private area: AreaSize = DEFAULT_AREA;

  private constructor(context: Context, parts: RuntimeParts) {
    const { canvasList, storage, persistence, app } = parts;
    this.context = context;
    // 登记表和加载器共用一张插件身份表：加载器记谁是哪个插件，登记表按它认、记下谁登记了什么
    const { pluginTable } = parts;
    this.pluginTable = pluginTable;
    context.provide('app', app);
    this.shellServices = new ShellServices(context, {
      roles: parts.uiRoles,
      isUserGesture: parts.isUserGesture,
    });
    this.windowLayers = new WindowLayers(context, parts.captureFocus);
    this.components = new ComponentRegistryService(context, pluginTable);
    this.cardTypes = new CardTypeRegistryService(context, pluginTable);
    this.shortcuts = new ShortcutCatalogService(context, {
      components: this.components,
      cardTypes: this.cardTypes,
      pluginTable,
    });
    this.themes = new ThemeRegistryService(context, pluginTable);
    this.componentHost = new ComponentHost({
      home: context,
      components: this.components,
      pluginTable,
    });
    // 到 host 的连接和配置由入口放在根上：它们在，加载器就跟着本机 host 的插件表起停前端半、装插件前先读缓存的启用配置
    BUILT_IN_THEMES.forEach((theme) => this.themes.register(theme));
    this.canvasList = canvasList;
    this.storage = storage;
    this.persistence = persistence;
    this.appUpdate = parts.appUpdate;
    this.revealLocalDataDirectory = parts.revealLocalDataDirectory;
    this.router = new OpenRouter({
      components: this.components,
      cardTypes: this.cardTypes,
      canvas: (canvasId) => this.canvas(canvasId),
      tabContent: (tabId) => this.componentHost.content(tabId),
      viewOf: (canvasId) => this.canvasView(canvasId),
      whenTabReady: (tabId) => this.componentHost.whenReady(tabId),
      // 只读的页面上打开请求直接被拒：不新开卡、不改任何规则（需求 0004）
      isReadOnly: () => this.persistence.isReadOnly(),
      isUserGesture: parts.isUserGesture,
      logError: (message, error) => this.logError(message, error),
    });
    // 构造时就登记成 ctx.open：页签的模型都挂在这个上下文下面，在 create 里就能用
    this.openService = new OpenRequestService(context, this.componentHost);
  }

  /** 由 {@link startWorkbench} 调用；先读出存储、建好登记表和画布列表模型，再打开当前画布。 */
  static async start(options: WorkbenchOptions): Promise<WorkbenchRuntime> {
    const { root } = options;
    // 包一层对象再交给 resolve：Context 是代理，Promise 会去读它的 then
    const { context } = await new Promise<{ context: Context }>((resolve) => {
      root.plugin({
        name: 'openatelier.workbench',
        apply: (pluginContext: Context) => resolve({ context: pluginContext }),
      });
    });
    const logger = context.logger('storage');
    const log = {
      warn: (message: string) => logger.warn(message),
      error: (message: string, error: unknown) => logger.error(message, error),
    };
    const storage = await StorageSession.open({
      platform: options.platform,
      appVersion: options.app.version,
      log,
    });
    const persistence = await CanvasPersistence.open({
      session: storage,
      partition: storage.partition(CANVAS_PARTITION),
      scheduler: options.platform.scheduler,
      firstCanvas: options.firstCanvas,
      unreadableCanvas: options.unreadableCanvas,
      log,
    });
    const canvasList = await createModelInstance({
      parent: context,
      id: 'canvas-list',
      definition: canvasListModel,
      params: listAtStartup(persistence.workbench.list, options.startupCanvas),
      isReadOnly: () => persistence.isReadOnly(),
    });
    const runtime = new WorkbenchRuntime(context, {
      canvasList,
      storage,
      persistence,
      app: options.app,
      pluginTable: options.pluginTable,
      isUserGesture: options.isUserGesture ?? (() => false),
      captureFocus: options.captureFocus ?? NO_FOCUS,
      uiRoles: options.uiRoles ?? NO_UI_ROLES_STARTING,
      appUpdate: options.appUpdate,
      revealLocalDataDirectory: options.revealLocalDataDirectory,
    });
    runtime.listen();
    const { activeCanvasId } = canvasList.getState();
    if (activeCanvasId !== null) {
      await runtime.openCanvas(activeCanvasId);
    }
    return runtime;
  }

  /** 已经打开的画布的模型；还没打开过、或者正在打开时返回 `undefined`。 */
  canvas(canvasId: CanvasId): ModelInstanceOf<typeof canvasModel> | undefined {
    return this.entries.get(canvasId)?.model;
  }

  /** 这张画布的记录读不出来、显示为空白（原数据进了隔离表）。 */
  isCanvasUnreadable(canvasId: CanvasId): boolean {
    return this.persistence.workbench.unreadableCanvasIds.has(canvasId);
  }

  /** 画布打开了、关了就调 `listener`；返回取消订阅的函数。页签的内容变了看组件宿主。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 界面报告这张画布上哪些卡露在视口里；据此暂停、恢复页签的模型。 */
  setVisibleCards(canvasId: CanvasId, cardIds: Iterable<CardId>): void {
    const entry = this.entries.get(canvasId);
    if (entry === undefined) {
      return;
    }
    entry.visibleCards = new Set(cardIds);
    this.updateActivation(entry);
  }

  /**
   * 界面报告画布区多大、这张画布的镜头此刻在哪：新开的卡在眼前找空位，格子按画布区换成像素（需求 0186）。
   * 画布区大小所有画布共用，没显示过的画布也按它算。
   */
  setViewport(
    canvasId: CanvasId,
    viewport: { readonly camera: Camera; readonly area: AreaSize },
  ): void {
    this.area = viewport.area;
    const entry = this.entries.get(canvasId);
    if (entry !== undefined) {
      entry.camera = viewport.camera;
    }
  }

  /** 一格多大：插件给的格子按它换成像素；界面还没报告过画布区时按默认大小算。 */
  cellSize(): CellSize {
    return cellSizeOf(this.area);
  }

  /** 每次按跳转规则打开（含被拒的）之后调 `listener`：界面据此做到达提示；返回取消订阅的函数。 */
  subscribeOpens(listener: (event: OpenEvent) => void): () => void {
    return this.router.subscribe(listener);
  }

  /** 每次 `ctx.open.focus` 切过去之后调 `listener`：界面据此把卡滚进视口、闪一下；返回取消订阅的函数。 */
  subscribeFocus(listener: (event: FocusEvent) => void): () => void {
    return this.router.subscribeFocus(listener);
  }

  /** 打开一张画布：建它的模型和上面所有页签的模型。已经打开了就直接返回。 */
  async openCanvas(canvasId: CanvasId): Promise<void> {
    if (this.entries.has(canvasId)) {
      return;
    }
    const entry: CanvasEntry = {
      id: canvasId,
      model: undefined,
      tabs: new Map(),
      visibleCards: new Set(),
      stopTracking: undefined,
      camera: undefined,
    };
    this.entries.set(canvasId, entry);
    const model = await createModelInstance({
      parent: this.context,
      id: canvasId,
      definition: canvasModel,
      params: this.persistence.layoutOf(canvasId),
      isReadOnly: () => this.persistence.isReadOnly(),
    });
    if (this.entries.get(canvasId) !== entry) {
      // 建好之前画布已经删掉或者重新读过了，这个实例没人要
      await model.dispose();
      return;
    }
    entry.model = model;
    entry.stopTracking = this.persistence.changeTracker.trackCanvas(canvasId, model);
    model.subscribe(() => this.reconcileTabs(entry));
    this.reconcileTabs(entry);
    this.changes.notify();
  }

  /** 新建一张空白卡片：里面一个空白页签，大小是 {@link BLANK_CARD_SIZE}。 @throws（Promise 失败）画布没打开时 */
  async createBlankCard(input: CreateBlankCardInput): Promise<{ cardId: CardId; tabId: TabId }> {
    return this.requireCanvas(input.canvasId).dispatch('createCard', {
      tab: BLANK_TAB,
      size: BLANK_CARD_SIZE,
      at: input.at,
      beside: input.beside,
      view: this.canvasView(input.canvasId),
    });
  }

  /** 在卡里加一个空白页签并切过去。 @throws（Promise 失败）画布没打开、没有这张卡时 */
  async addBlankTab(input: {
    readonly canvasId: CanvasId;
    readonly cardId: CardId;
  }): Promise<{ tabId: TabId }> {
    return this.requireCanvas(input.canvasId).dispatch('addTab', {
      cardId: input.cardId,
      tab: BLANK_TAB,
    });
  }

  /**
   * 把一个空白页签换成某种卡片：页签 id 和位置不变，再按卡片类型指向的组件建它的模型。
   * 刚新增、没动过的空白卡顺带换成这种卡片的 `defaultSize`（规矩见画布模型的 `fillBlankTab`）。
   * @throws（Promise 失败）卡片类型或它指向的组件没登记、画布没打开、这个页签不是空白页签时
   */
  async fillBlankTab(input: FillBlankTabInput): Promise<void> {
    const { cardType, canvas } = this.requireCardType(input.canvasId, input.cardTypeId);
    // 页签记上组件所属插件登记在的那台主机，以后一直对着它（需求 0255）；外壳自己登记的组件没有主机
    const hostId = this.pluginTable.declaredHostOf(cardType.component);
    await canvas.dispatch('fillBlankTab', {
      tabId: input.tabId,
      tab: {
        kind: 'content',
        component: cardType.component,
        params: {},
        ...(hostId === undefined ? {} : { hostId }),
      },
      size: cardType.defaultSize,
      cell: this.cellSize(),
    });
  }

  /**
   * 本机 host 的插件市场（`ctx.pluginMarket`，需求 0257）：画布上「需要插件」的占位从这里装（需求 0260）。页面这一侧的插件机制
   * 还没起（只有外壳的测试）时没有。
   */
  pluginMarket(): PluginMarketService | undefined {
    return this.context.get('pluginMarket');
  }

  /** 页面的主机连接 `ctx.hosts`：主机门面按它转（需求 0270）；只测外壳的上下文里没有。 */
  hosts(): HostConnections | undefined {
    return this.context.get('hosts');
  }

  /** 外观 `ctx.appearance`（需求 0103）：页面入口在画出界面之前放上；只测外壳的上下文里没有（需求 0283 外观门面按它转）。 */
  appearance(): AppearanceService | undefined {
    return this.context.get('appearance');
  }

  /**
   * 页面的配置 `ctx.config`（需求 0050）：页面入口连 host 时放在根上；只测外壳的上下文里没有（需求 0284 配置门面按它转）。
   */
  config(): ConfigStore | undefined {
    return this.context.get('config');
  }

  /** 界面上发生的错误（视图渲染出错、页签信息算不出来）记进工作台的日志。 */
  reportError(message: string, error: unknown): void {
    this.logError(message, error);
  }

  /** 关掉工作台：关掉存储会话，销毁所有模型，撤掉登记表。 */
  async dispose(): Promise<void> {
    this.storage.close();
    await this.context.fiber.dispose();
  }

  /**
   * 这张画布此刻看到的样子：界面报告过的镜头（没报告过用模型里记的）和画布区大小（没报告过用默认大小）。
   * 新开的卡在这里面找空位，格子按它换成像素。
   */
  canvasView(canvasId: CanvasId): CanvasView {
    const entry = this.entries.get(canvasId);
    const camera = entry?.camera ?? entry?.model?.getState().camera ?? HOME_CAMERA;
    return canvasViewOf(camera, this.area);
  }

  private requireCanvas(canvasId: CanvasId): ModelInstanceOf<typeof canvasModel> {
    const canvas = this.canvas(canvasId);
    if (canvas === undefined) {
      throw new Error(`画布 ${canvasId} 还没打开`);
    }
    return canvas;
  }

  private requireCardType(canvasId: CanvasId, cardTypeId: string) {
    const cardType = this.cardTypes.get(cardTypeId);
    if (cardType === undefined) {
      throw new Error(`卡片类型 ${cardTypeId} 没登记`);
    }
    // 插件声明了的组件代码还没跑也能建：页签要画时才触发它（需求 0250）
    const isKnownComponent =
      this.components.get(cardType.component) !== undefined ||
      this.pluginTable.declaredOwnerOf(cardType.component) !== undefined;
    if (!isKnownComponent) {
      throw new Error(`卡片类型 ${cardTypeId} 指向的组件 ${cardType.component} 没登记`);
    }
    return { cardType, canvas: this.requireCanvas(canvasId) };
  }

  private listen(): void {
    const tracker = this.persistence.changeTracker;
    this.canvasList.subscribe(() => tracker.handleListChange(this.canvasList.getState()));
    this.canvasList.subscribe(() => this.handleCanvasListChange());
    subscribeSettingsOpen(this.settingsEntry(), () => this.handleSettingsChange());
    this.persistence.onReload((scope) => this.reload(scope));
    // 只读和可编辑之间切换时，视图要跟着把输入框禁掉或放开；页签上的提示变了也要重画
    this.storage.subscribe(() => this.changes.notify());
    this.persistence.subscribe(() => this.changes.notify());
  }

  /**
   * 存储里的数据换了（别的页面写了、或者这个页面接管了编辑）：画布列表一律换成新读出来的那一份——画布的名字和
   * 图标也在画布记录里，只重开画布模型看不到改名和换图标。整个换掉时所有打开的画布都重建；只有几张画布变了
   * 就只重开那几张。这个页面正看着的画布还在，就留在它上面。
   */
  private reload(scope: ReloadScope): void {
    const changed = scope.kind === 'canvases' ? scope.canvasIds : [...this.entries.keys()];
    for (const canvasId of changed) {
      const entry = this.entries.get(canvasId);
      if (entry !== undefined) {
        this.closeCanvas(entry, 'reload');
      }
    }
    const loaded = this.persistence.workbench.list;
    const current = this.canvasList.getState().activeCanvasId;
    const isCurrentKept = loaded.canvases.some((canvas) => canvas.id === current);
    const activeCanvasId = isCurrentKept ? current : loaded.activeCanvasId;
    // 画布列表换掉会引出 handleCanvasListChange，当前画布由它重新打开
    this.canvasList
      .dispatch('loadCanvases', { canvases: [...loaded.canvases], activeCanvasId })
      .catch((error: unknown) => this.logError('画布列表没能换成新读出来的', error));
  }

  private handleCanvasListChange(): void {
    const { canvases, activeCanvasId } = this.canvasList.getState();
    const existingIds = new Set(canvases.map((canvas) => canvas.id));
    for (const entry of this.entries.values()) {
      if (!existingIds.has(entry.id)) {
        this.closeCanvas(entry, 'deleted');
      }
    }
    this.entries.forEach((entry) => this.updateActivation(entry));
    if (activeCanvasId === null) {
      return;
    }
    this.openCanvas(activeCanvasId).catch((error: unknown) =>
      this.logError(`画布 ${activeCanvasId} 打不开`, error),
    );
  }

  // 删掉的画布等存储写完（删画布的那个事务成功）再销毁模型；重新读的画布直接销毁。页签的模型在组件宿主那里，跟着一个个撤
  private closeCanvas(entry: CanvasEntry, reason: 'deleted' | 'reload'): void {
    this.entries.delete(entry.id);
    entry.stopTracking?.();
    const release: ComponentRelease = reason === 'deleted' ? 'closed' : 'reload';
    entry.tabs.forEach((mounted) => mounted.release(release));
    entry.tabs.clear();
    const dispose = (): void => {
      entry.model
        ?.dispose()
        .catch((error: unknown) => this.logError(`画布 ${entry.id} 没能销毁干净`, error));
    };
    if (reason === 'deleted') {
      this.persistence.changeTracker.afterSaved(dispose);
    } else {
      dispose();
    }
    this.changes.notify();
  }

  // 设置盖着画布时画布上的页签暂停，跟切到别的画布一样
  private handleSettingsChange(): void {
    this.entries.forEach((entry) => this.updateActivation(entry));
    this.changes.notify();
  }

  // 画布状态一变就对一遍：关掉的页签撤（存储写完再销毁），新来的内容页签挂上，不看卡画没画
  private reconcileTabs(entry: CanvasEntry): void {
    const presentIds = new Set(contentTabsOn(entry).map((tab) => tab.id));
    for (const [tabId, mounted] of entry.tabs) {
      if (!presentIds.has(tabId)) {
        entry.tabs.delete(tabId);
        mounted.release('closed');
      }
    }
    for (const tab of contentTabsOn(entry)) {
      if (!entry.tabs.has(tab.id)) {
        entry.tabs.set(tab.id, this.mountTab(entry, tab));
      }
    }
    this.updateActivation(entry);
  }

  private mountTab(entry: CanvasEntry, tab: ContentTabState): MountedComponent {
    const location = { canvasId: entry.id, tabId: tab.id };
    return this.componentHost.mount({
      tabId: tab.id,
      componentId: tab.component,
      hostId: tab.hostId,
      params: tab.params,
      host: {
        open: {
          request: (openRequest) => this.router.request(location, openRequest),
          locate: (kind, target) => this.router.locate(location, { kind, target }),
          focus: (cardId, tabId) => this.router.focus(location, { cardId, tabId }),
        },
      },
      storage: this.tabStorage(location),
    });
  }

  // 页签的内容跟着画布存：读存着的、盯着写、关掉的等存好再销毁、只读时拒掉改内容的命令
  private tabStorage(location: {
    readonly canvasId: CanvasId;
    readonly tabId: TabId;
  }): ComponentStorage {
    const { persistence } = this;
    return {
      restore: (definition) => persistence.restoreTab(location.tabId, definition),
      track: (model, definition) => persistence.changeTracker.trackTab(location, model, definition),
      afterSaved: (run) => persistence.changeTracker.afterSaved(run),
      isReadOnly: () => persistence.isReadOnly(),
    };
  }

  private updateActivation(entry: CanvasEntry): void {
    const isActiveCanvas = this.canvasList.getState().activeCanvasId === entry.id;
    const isCanvasShown = isActiveCanvas && !isSettingsOpenNow(this.settingsEntry());
    const activeTabs = tabsThatShouldBeActive(entry, isCanvasShown);
    entry.tabs.forEach((mounted, tabId) => mounted.setActive(activeTabs.has(tabId)));
  }

  // 设置开着时画布上的页签暂停：经设置入口问（需求 0269），提供方不在当没开
  private settingsEntry(): PageFacade<SettingsEntryApi> {
    return this.shellServices.kernelFacade(settingsEntryContract);
  }

  private logError(message: string, error: unknown): void {
    this.context.logger('workbench').error(message, error);
  }
}

/**
 * 在 cordis 根上下文上启动工作台：打开存储会话（能编辑还是只读、读出并修好数据），建组件和卡片类型的登记表
 * （`ctx.components`、`ctx.cardTypes`）、画布列表模型和当前画布，以及 `ctx.app`。插件由入口另建的 `PageLoader` 按本机 host 的注册表装（需求 0242），
 * 要等的服务写在各自的 `inject` 里。
 */
export function startWorkbench(options: WorkbenchOptions): Promise<WorkbenchRuntime> {
  return WorkbenchRuntime.start(options);
}

/** 建客户端的 cordis 根上下文。入口和界面不直接依赖 cordis，经这里拿根。 */
export function createClientRoot(): Context {
  return new Context();
}
