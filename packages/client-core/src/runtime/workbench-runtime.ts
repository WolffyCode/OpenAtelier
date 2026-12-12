import type { HostId } from '@openatelier/protocol';
import type {
  AppInfo,
  CanvasId,
  CardId,
  ComponentDefinition,
  StartupCanvas,
  TabId,
} from '@openatelier/sdk';
import { Context } from 'cordis';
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
import {
  createModelInstance,
  type ModelInstance,
  type ModelInstanceOf,
} from '../models/model-instance.ts';
import { createChangeNotifier } from '../notifier.ts';
import type { PluginMarketService } from '../plugins/plugin-market-service.ts';
import type { PluginTable } from '../plugins/plugin-table.ts';
import { ShellServices } from '../plugins/shell-services.ts';
import { WindowLayers, type CaptureFocus } from '../plugins/window-layers.ts';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import { ThemeRegistryService } from '../registries/theme-registry.ts';
import { SettingsPageService } from '../settings/settings-page.ts';
import { SettingsTabRegistryService } from '../settings/settings-tab-registry.ts';
import { ShortcutCatalogService } from '../shortcuts/shortcut-catalog.ts';
import {
  WorkbenchPersistence,
  type PersistenceOptions,
  type ReloadScope,
} from '../storage/persistence.ts';
import type { StoragePlatform } from '../storage/platform.ts';
import { tabsThatShouldBeActive, type CanvasEntry } from './canvas-entry.ts';
import { ComponentHost } from './component-host.ts';
import { OpenRouter, type FocusEvent, type OpenEvent } from './open-router.ts';
import { OpenRequestService } from './open-service.ts';
import {
  isWaitingContent,
  waitingContentOf,
  whenModelReady,
  type TabContent,
} from './tab-content.ts';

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
}

/** 页签的模型怎么撤：页签关了（存储写完再销毁）、要重建（先把没写的写掉）、整张画布重新读（直接销毁）。 */
type TabRemoval = 'closed' | 'restart' | 'reload';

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
  readonly persistence: WorkbenchPersistence;
  readonly app: AppInfo;
  readonly isUserGesture: () => boolean;
  readonly captureFocus: CaptureFocus;
}

/**
 * 工作台运行时：画布列表模型、按需打开的画布模型、每个页签的模型，以及组件和卡片类型的登记表。
 * 页签的模型挂在它所在画布模型的 fiber 下面，所以页签换卡时模型不变，删画布时一起销毁。
 */
export class WorkbenchRuntime {
  /** 框架内部共用的插件归属表；配置、状态服务通过 identityOf 识别调用方。 */
  readonly pluginTable: PluginTable;
  readonly components: ComponentRegistryService;
  readonly cardTypes: CardTypeRegistryService;
  /** 设置页签 `ctx.settingsTabs`：插件往里登记，界面从这里列出来（需求 0048）。 */
  readonly settingsTabs: SettingsTabRegistryService;
  /** 设置页 `ctx.settings`：开着没有、正看哪个页签、开着哪些卡。 */
  readonly settings: SettingsPageService;
  /** 快捷键清单 `ctx.shortcuts`。 */
  readonly shortcuts: ShortcutCatalogService;
  /** 主题 `ctx.themes`：外壳自带的两套在这里登记，插件的主题也登记在这里（需求 0103）。 */
  readonly themes: ThemeRegistryService;
  /** 内核页面侧服务的提供方表 `ctx.shellServices`（需求 0264）：工作台挂实现，壳子和插件按契约拿门面。 */
  readonly shellServices: ShellServices;
  /** 内核窗口上的三层 `ctx.windowLayers`（需求 0265）：界面系统插件经 `ctx.layers` 往上挂根，工作台画。 */
  readonly windowLayers: WindowLayers;
  readonly canvasList: ModelInstanceOf<typeof canvasListModel>;
  /** 存储会话：能编辑还是只读、写入有没有问题、页签和画布上的提示、「在这里编辑」。 */
  readonly persistence: WorkbenchPersistence;
  private readonly context: Context;
  private readonly entries = new Map<CanvasId, CanvasEntry>();
  private readonly changes = createChangeNotifier();
  private readonly router: OpenRouter;
  private readonly openService: OpenRequestService;
  /** 组件宿主认宿主的那一半：页签、设置里的卡建好模型时登记宿主回调，`ctx.open` 按它转（需求 0264）。 */
  private readonly componentHost = new ComponentHost();
  /** 界面最近一次报告的画布区大小。 */
  private area: AreaSize = DEFAULT_AREA;

  private constructor(context: Context, parts: RuntimeParts) {
    const { canvasList, persistence, app } = parts;
    this.context = context;
    // 登记表和加载器共用一张插件身份表：加载器记谁是哪个插件，登记表按它认、记下谁登记了什么
    const { pluginTable } = parts;
    this.pluginTable = pluginTable;
    context.provide('app', app);
    this.shellServices = new ShellServices(context);
    this.windowLayers = new WindowLayers(context, parts.captureFocus);
    this.components = new ComponentRegistryService(context, pluginTable);
    this.cardTypes = new CardTypeRegistryService(context, pluginTable);
    this.shortcuts = new ShortcutCatalogService(context, {
      components: this.components,
      cardTypes: this.cardTypes,
      pluginTable,
    });
    this.settingsTabs = new SettingsTabRegistryService(context, pluginTable);
    this.themes = new ThemeRegistryService(context, pluginTable);
    // 到 host 的连接和配置由入口放在根上：它们在，加载器就跟着本机 host 的插件表起停前端半、装插件前先读缓存的启用配置
    BUILT_IN_THEMES.forEach((theme) => this.themes.register(theme));
    this.settings = new SettingsPageService(context, {
      pluginTable,
      tabs: this.settingsTabs,
      components: this.components,
      componentHost: this.componentHost,
    });
    this.canvasList = canvasList;
    this.persistence = persistence;
    this.router = new OpenRouter({
      components: this.components,
      cardTypes: this.cardTypes,
      canvas: (canvasId) => this.canvas(canvasId),
      tabContent: (tabId) => this.tabContent(tabId),
      viewOf: (canvasId) => this.canvasView(canvasId),
      whenTabReady: (tabId) => this.whenTabReady(tabId),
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
    const persistenceOptions: PersistenceOptions = {
      ...options,
      appVersion: options.app.version,
      log: {
        warn: (message) => logger.warn(message),
        error: (message, error) => logger.error(message, error),
      },
    };
    const persistence = await WorkbenchPersistence.open(persistenceOptions);
    const canvasList = await createModelInstance({
      parent: context,
      id: 'canvas-list',
      definition: canvasListModel,
      params: listAtStartup(persistence.workbench.list, options.startupCanvas),
      isReadOnly: () => persistence.isReadOnly(),
    });
    const runtime = new WorkbenchRuntime(context, {
      canvasList,
      persistence,
      app: options.app,
      pluginTable: options.pluginTable,
      isUserGesture: options.isUserGesture ?? (() => false),
      captureFocus: options.captureFocus ?? NO_FOCUS,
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

  /** 页签的内容，设置里的卡也算；不在任何已打开的画布上、也不在设置里时返回 `undefined`。 */
  tabContent(tabId: TabId): TabContent | undefined {
    for (const entry of this.entries.values()) {
      const content = entry.tabs.get(tabId);
      if (content !== undefined) {
        return content;
      }
    }
    return this.settings.content(tabId);
  }

  /** 这张画布的记录读不出来、显示为空白（原数据进了隔离表）。 */
  isCanvasUnreadable(canvasId: CanvasId): boolean {
    return this.persistence.workbench.unreadableCanvasIds.has(canvasId);
  }

  /** 页签的模型现在是不是活动的；只有活动的页签才挂视图。 */
  isTabActive(tabId: TabId): boolean {
    const content = this.tabContent(tabId);
    return content?.status === 'ready' && content.model.isActive;
  }

  /** 画布打开了、页签的内容变了、页签暂停或恢复了，就调 `listener`；返回取消订阅的函数。 */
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
      tabTrackers: new Map(),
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

  /** 页签、设置里的卡的模型建失败了，再建一次。 */
  retryTab(tabId: TabId): void {
    this.settings.retry(tabId);
    for (const entry of this.entries.values()) {
      const tab = contentTabsOn(entry).find((each) => each.id === tabId);
      if (tab !== undefined) {
        this.startTab(entry, tab);
      }
    }
  }

  /** 界面上发生的错误（视图渲染出错、页签信息算不出来）记进工作台的日志。 */
  reportError(message: string, error: unknown): void {
    this.logError(message, error);
  }

  /** 关掉工作台：关掉存储会话，销毁所有模型，撤掉登记表。 */
  async dispose(): Promise<void> {
    this.persistence.close();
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

  // 页签刚加进画布时模型还在建；等它建好再交代 reveal，建不起来或者页签没了就算了
  /**
   * 等这个页签的模型建好（它的插件正在起的也等）；建不起来、打不开、插件起不来或取不到、页签没了时得到 `undefined`。
   */
  whenTabReady(tabId: TabId): Promise<ModelInstance | undefined> {
    return whenModelReady(
      () => this.tabContent(tabId),
      (listener) => this.changes.subscribe(listener),
    );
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
    this.components.subscribe(() => this.handleComponentsChange());
    this.pluginTable.subscribe(() => this.handlePluginTableChange());
    this.settings.subscribe(() => this.handleSettingsChange());
    this.persistence.onReload((scope) => this.reload(scope));
    // 只读和可编辑之间切换时，视图要跟着把输入框禁掉或放开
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

  // 删掉的画布等存储写完（删画布的那个事务成功）再销毁模型；重新读的画布直接销毁
  private closeCanvas(entry: CanvasEntry, reason: 'deleted' | 'reload'): void {
    this.entries.delete(entry.id);
    entry.stopTracking?.();
    entry.tabTrackers.forEach((stopTracking) => stopTracking({ shouldFlush: false }));
    entry.tabTrackers.clear();
    // 页签的模型都挂在画布模型下面，画布模型一销毁它们也跟着销毁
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

  private handleComponentsChange(): void {
    for (const entry of this.entries.values()) {
      for (const [tabId, content] of entry.tabs) {
        const isRegistered = this.components.get(content.componentId) !== undefined;
        if (isWaitingContent(content) === isRegistered) {
          this.restartTab(entry, tabId);
        }
      }
    }
  }

  // 组件还没挂上的页签跟着插件表换占位（需求 0255）：正在启动、起不来、取不到。声明它的插件这一代还没触发过的（注册表比画布
  // 晚到、换了代）再请一次；触发过的不再叫：取不到的由触发器等重连再取
  private handlePluginTableChange(): void {
    for (const entry of this.entries.values()) {
      for (const tab of contentTabsOn(entry)) {
        const content = entry.tabs.get(tab.id);
        if (content === undefined || !isWaitingContent(content)) {
          continue;
        }
        if (this.pluginTable.isAwaitingTrigger(tab.component)) {
          this.pluginTable.requestComponent(tab.component, tab.hostId ?? null);
        }
        const next = waitingContentOf(this.pluginTable, tab.component);
        if (JSON.stringify(next) !== JSON.stringify(content)) {
          this.setTabContent(entry, tab.id, next);
        }
      }
    }
  }

  // 设置盖着画布时画布上的页签暂停，跟切到别的画布一样
  private handleSettingsChange(): void {
    this.entries.forEach((entry) => this.updateActivation(entry));
    this.changes.notify();
  }

  private restartTab(entry: CanvasEntry, tabId: TabId): void {
    const tab = contentTabsOn(entry).find((each) => each.id === tabId);
    this.removeTab(entry, tabId, 'restart');
    // 撤的那一下没通知：页签已经不在画布上、不再起了，这时补上
    if (tab === undefined) {
      this.changes.notify();
      return;
    }
    this.startTab(entry, tab);
  }

  private reconcileTabs(entry: CanvasEntry): void {
    const tabs = contentTabsOn(entry);
    const presentIds = new Set(tabs.map((tab) => tab.id));
    for (const tabId of entry.tabs.keys()) {
      if (!presentIds.has(tabId)) {
        this.removeTab(entry, tabId, 'closed');
      }
    }
    for (const tab of tabs) {
      if (!entry.tabs.has(tab.id)) {
        this.startTab(entry, tab);
      }
    }
    this.updateActivation(entry);
  }

  private startTab(entry: CanvasEntry, tab: ContentTabState): void {
    const component = this.components.get(tab.component);
    const parent = entry.model?.context;
    if (component === undefined || parent === undefined) {
      // 组件挂上以后按「组件来了就重起页签」画出来
      this.setTabContent(entry, tab.id, waitingContentOf(this.pluginTable, tab.component));
    } else {
      this.loadTab(entry, tab, { component, parent });
    }
    // 页签要画了就触发它的插件（设计第 7.2 节）：前端部分起过了也照样叫，页签对着的主机还没请过的这时请它带起后台部分。
    // 先填好内容再叫：触发会同步通知插件表，别的页签换占位时运行时会通知，这个页签那时不能空着（等它的会当成「页签没了」）
    this.pluginTable.requestComponent(tab.component, tab.hostId ?? null);
  }

  // 按挂上的组件建这个页签的模型：先读存着的内容，比组件新就打不开；建好之前是「建模型中」
  private loadTab(
    entry: CanvasEntry,
    tab: ContentTabState,
    found: { readonly component: ComponentDefinition; readonly parent: Context },
  ): void {
    const { component, parent } = found;
    const restored = this.persistence.restoreTab(tab.id, component.model);
    if (restored.kind === 'newer') {
      this.setTabContent(entry, tab.id, { status: 'newer-content', componentId: tab.component });
      return;
    }
    const loading: TabContent = { status: 'loading', componentId: tab.component };
    this.setTabContent(entry, tab.id, loading);
    createModelInstance({
      parent,
      id: tab.id,
      definition: component.model,
      params: tab.params,
      prepareContext: (context) => this.pluginTable.adopt(context, component.id),
      persisted: restored.kind === 'restored' ? restored.persisted : undefined,
      isReadOnly: () => this.persistence.isReadOnly(),
    }).then(
      (model) =>
        this.finishTab(entry, { tabId: tab.id, loading, component, hostId: tab.hostId }, model),
      (error: unknown) => this.failTab(entry, { tabId: tab.id, loading }, error),
    );
  }

  private finishTab(
    entry: CanvasEntry,
    request: {
      tabId: TabId;
      loading: TabContent;
      component: ComponentDefinition;
      hostId: HostId | undefined;
    },
    model: ModelInstance,
  ): void {
    if (entry.tabs.get(request.tabId) !== request.loading) {
      // 建好之前页签已经关掉或者重建了，这个实例没人要
      model
        .dispose()
        .catch((error: unknown) =>
          this.logError(`页签 ${request.tabId} 的模型没能销毁干净`, error),
        );
      return;
    }
    const content: TabContent = {
      status: 'ready',
      componentId: request.component.id,
      component: request.component,
      model,
      hostId: request.hostId,
    };
    const location = { canvasId: entry.id, tabId: request.tabId };
    const tracker = this.persistence.changeTracker;
    entry.tabTrackers.set(
      request.tabId,
      tracker.trackTab(location, model, request.component.model),
    );
    this.componentHost.attach(model.context.fiber, {
      open: {
        request: (openRequest) => this.router.request(location, openRequest),
        locate: (kind, target) => this.router.locate(location, { kind, target }),
        focus: (cardId, tabId) => this.router.focus(location, { cardId, tabId }),
      },
    });
    this.setTabContent(entry, request.tabId, content);
    this.updateActivation(entry);
  }

  private failTab(
    entry: CanvasEntry,
    request: { tabId: TabId; loading: TabContent },
    error: unknown,
  ): void {
    this.logError(`页签 ${request.tabId} 的内容建不起来`, error);
    if (entry.tabs.get(request.tabId) === request.loading) {
      this.setTabContent(entry, request.tabId, {
        status: 'failed',
        componentId: request.loading.componentId,
        error,
      });
    }
  }

  // 关掉的页签等存储写完（布局和删内容的那个事务成功）再销毁模型；要重建的先把没写的内容写掉
  private removeTab(entry: CanvasEntry, tabId: TabId, removal: TabRemoval): void {
    const content = entry.tabs.get(tabId);
    entry.tabs.delete(tabId);
    entry.tabTrackers.get(tabId)?.({ shouldFlush: removal === 'restart' });
    entry.tabTrackers.delete(tabId);
    if (content?.status === 'ready') {
      this.componentHost.detach(content.model.context.fiber);
      const dispose = (): void => {
        content.model
          .dispose()
          .catch((error: unknown) => this.logError(`页签 ${tabId} 的模型没能销毁干净`, error));
      };
      if (removal === 'closed') {
        this.persistence.changeTracker.afterSaved(dispose);
      } else {
        dispose();
      }
    }
    // 重起的页签马上由 startTab 填上新内容再通知：这里通知的话，等它的人会读到「页签没了」，当成结束
    if (removal !== 'restart') {
      this.changes.notify();
    }
  }

  private setTabContent(entry: CanvasEntry, tabId: TabId, content: TabContent): void {
    entry.tabs.set(tabId, content);
    this.changes.notify();
  }

  private updateActivation(entry: CanvasEntry): void {
    const isActiveCanvas = this.canvasList.getState().activeCanvasId === entry.id;
    const isCanvasShown = isActiveCanvas && !this.settings.getState().isOpen;
    const activeTabs = tabsThatShouldBeActive(entry, isCanvasShown);
    let hasChanged = false;
    for (const [tabId, content] of entry.tabs) {
      if (content.status !== 'ready') {
        continue;
      }
      const shouldBeActive = activeTabs.has(tabId);
      hasChanged ||= content.model.isActive !== shouldBeActive;
      if (shouldBeActive) {
        content.model.activate();
      } else {
        content.model.deactivate();
      }
    }
    if (hasChanged) {
      this.changes.notify();
    }
  }

  private logError(message: string, error: unknown): void {
    this.context.logger('workbench').error(message, error);
  }
}

/**
 * 在 cordis 根上下文上启动工作台：打开存储会话（能编辑还是只读、读出并修好数据），建组件和卡片类型的登记表
 * （`ctx.components`、`ctx.cardTypes`）、设置（`ctx.settingsTabs`、`ctx.settings`）、
 * 画布列表模型和当前画布，以及 `ctx.app`。插件由入口另建的 `PageLoader` 按本机 host 的注册表装（需求 0242），
 * 要等的服务写在各自的 `inject` 里。
 */
export function startWorkbench(options: WorkbenchOptions): Promise<WorkbenchRuntime> {
  return WorkbenchRuntime.start(options);
}

/** 建客户端的 cordis 根上下文。入口和界面不直接依赖 cordis，经这里拿根。 */
export function createClientRoot(): Context {
  return new Context();
}
