import type { CanvasId, CardId, ComponentDefinition, TabId } from '@openatelier/sdk';
import { Context, type Fiber } from 'cordis';
import { createCanvasId } from '../ids.ts';
import type { GridCell } from '../layout/grid.ts';
import { canvasListModel } from '../models/canvas-list-model.ts';
import { canvasModel } from '../models/canvas-model.ts';
import { BLANK_CARD_SIZE, type ContentTabState, type TabState } from '../models/canvas-state.ts';
import {
  createModelInstance,
  type ModelInstance,
  type ModelInstanceOf,
} from '../models/model-instance.ts';
import { createChangeNotifier } from '../notifier.ts';
import { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import { ComponentRegistryService } from '../registries/component-registry.ts';
import { tabsThatShouldBeActive, type CanvasEntry } from './canvas-entry.ts';
import { OpenRouter, type OpenEvent, type TabSource } from './open-router.ts';
import { OpenRequestService } from './open-service.ts';
import type { TabContent } from './tab-content.ts';

/** {@link startWorkbench} 的参数。 */
export interface WorkbenchOptions {
  /** 工作台挂在哪个 cordis 根上下文上；插件也装在这个根上。用 {@link createClientRoot} 建。 */
  readonly root: Context;
  /** 第一次打开时那张空画布的名字和图标（名字按界面语言给）。 */
  readonly firstCanvas: { readonly name: string; readonly icon: string };
}

/** 新建空白卡片的参数。 */
export interface CreateBlankCardInput {
  readonly canvasId: CanvasId;
  /** 右键点的那一格（滚动画布坐标）；没有就在当前这一屏里找空位。 */
  readonly at?: GridCell | undefined;
  readonly viewCol: number;
}

/** 把空白页签换成某种卡片的参数。 */
export interface FillBlankTabInput {
  readonly canvasId: CanvasId;
  readonly tabId: TabId;
  readonly cardTypeId: string;
}

const EMPTY_CANVAS = { scrollCol: 0, cards: [] };

const BLANK_TAB = { kind: 'blank' } as const;

// 只有内容页签有模型；空白页签没有，运行时不为它记任何东西
function contentTabsOn(entry: CanvasEntry): ContentTabState[] {
  const tabs = entry.model?.getState().cards.flatMap((card) => card.tabs) ?? [];
  return tabs.filter((tab: TabState): tab is ContentTabState => tab.kind === 'content');
}

/**
 * 工作台运行时：图标栏模型、按需打开的画布模型、每个页签的模型，以及组件和卡片类型的登记表。
 * 页签的模型挂在它所在画布模型的 fiber 下面，所以页签换卡时模型不变，删画布时一起销毁。
 */
export class WorkbenchRuntime {
  readonly components: ComponentRegistryService;
  readonly cardTypes: CardTypeRegistryService;
  readonly canvasList: ModelInstanceOf<typeof canvasListModel>;
  private readonly context: Context;
  private readonly entries = new Map<CanvasId, CanvasEntry>();
  private readonly changes = createChangeNotifier();
  private readonly router: OpenRouter;
  private readonly openService: OpenRequestService;
  // 页签模型的 fiber → 页签在哪：打开服务从调用方的 fiber 往上找发起的页签
  private readonly tabFibers = new WeakMap<Fiber, TabSource>();

  private constructor(context: Context, canvasList: ModelInstanceOf<typeof canvasListModel>) {
    this.context = context;
    this.components = new ComponentRegistryService(context);
    this.cardTypes = new CardTypeRegistryService(context);
    this.canvasList = canvasList;
    this.router = new OpenRouter({
      components: this.components,
      cardTypes: this.cardTypes,
      tabOfFiber: (fiber) => this.tabFibers.get(fiber),
      canvas: (canvasId) => this.canvas(canvasId),
      tabContent: (tabId) => this.tabContent(tabId),
      viewColOf: (canvasId) => this.viewColOf(canvasId),
      whenTabReady: (tabId) => this.whenTabReady(tabId),
      logError: (message, error) => this.logError(message, error),
    });
    // 构造时就登记成 ctx.open：页签的模型都挂在这个上下文下面，在 create 里就能用
    this.openService = new OpenRequestService(context, this.router);
  }

  /** 由 {@link startWorkbench} 调用；先建好登记表和图标栏模型，再打开当前画布。 */
  static async start(options: WorkbenchOptions): Promise<WorkbenchRuntime> {
    const { root } = options;
    // 包一层对象再交给 resolve：Context 是代理，Promise 会去读它的 then
    const { context } = await new Promise<{ context: Context }>((resolve) => {
      root.plugin({
        name: 'openatelier.workbench',
        apply: (pluginContext: Context) => resolve({ context: pluginContext }),
      });
    });
    const canvasId = createCanvasId();
    const canvasList = await createModelInstance({
      parent: context,
      id: 'canvas-list',
      definition: canvasListModel,
      params: { canvases: [{ id: canvasId, ...options.firstCanvas }], activeCanvasId: canvasId },
    });
    const runtime = new WorkbenchRuntime(context, canvasList);
    runtime.listen();
    await runtime.openCanvas(canvasId);
    return runtime;
  }

  /** 已经打开的画布的模型；还没打开过、或者正在打开时返回 `undefined`。 */
  canvas(canvasId: CanvasId): ModelInstanceOf<typeof canvasModel> | undefined {
    return this.entries.get(canvasId)?.model;
  }

  /** 页签的内容；页签不在任何已打开的画布上时返回 `undefined`。 */
  tabContent(tabId: TabId): TabContent | undefined {
    for (const entry of this.entries.values()) {
      const content = entry.tabs.get(tabId);
      if (content !== undefined) {
        return content;
      }
    }
    return undefined;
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

  /** 界面报告这张画布的视口此刻看到的第一列；按规则新开的卡先找这一屏的空位。 */
  setViewColumn(canvasId: CanvasId, col: number): void {
    const entry = this.entries.get(canvasId);
    if (entry !== undefined) {
      entry.viewCol = col;
    }
  }

  /** 每次按跳转规则打开（含被拒的）之后调 `listener`：界面据此做到达提示；返回取消订阅的函数。 */
  subscribeOpens(listener: (event: OpenEvent) => void): () => void {
    return this.router.subscribe(listener);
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
      viewCol: undefined,
    };
    this.entries.set(canvasId, entry);
    const model = await createModelInstance({
      parent: this.context,
      id: canvasId,
      definition: canvasModel,
      params: EMPTY_CANVAS,
    });
    entry.model = model;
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
      viewCol: input.viewCol,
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
   * @throws（Promise 失败）卡片类型或它指向的组件没登记、画布没打开、这个页签不是空白页签时
   */
  async fillBlankTab(input: FillBlankTabInput): Promise<void> {
    const { cardType, canvas } = this.requireCardType(input.canvasId, input.cardTypeId);
    await canvas.dispatch('fillBlankTab', {
      tabId: input.tabId,
      tab: { kind: 'content', component: cardType.component, params: {} },
    });
  }

  /** 页签的模型建失败了，再建一次。 */
  retryTab(tabId: TabId): void {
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

  /** 关掉工作台：销毁所有模型，撤掉登记表。 */
  async dispose(): Promise<void> {
    await this.context.fiber.dispose();
  }

  private viewColOf(canvasId: CanvasId): number {
    const entry = this.entries.get(canvasId);
    return entry?.viewCol ?? entry?.model?.getState().scrollCol ?? 0;
  }

  // 页签刚加进画布时模型还在建；等它建好再交代 reveal，建不起来或者页签没了就算了
  private whenTabReady(tabId: TabId): Promise<ModelInstance | undefined> {
    return new Promise((resolve) => {
      const settle = (): boolean => {
        const content = this.tabContent(tabId);
        if (content?.status === 'loading') {
          return false;
        }
        resolve(content?.status === 'ready' ? content.model : undefined);
        return true;
      };
      if (settle()) {
        return;
      }
      const unsubscribe = this.changes.subscribe(() => {
        if (settle()) {
          unsubscribe();
        }
      });
    });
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
    if (this.components.get(cardType.component) === undefined) {
      throw new Error(`卡片类型 ${cardTypeId} 指向的组件 ${cardType.component} 没登记`);
    }
    return { cardType, canvas: this.requireCanvas(canvasId) };
  }

  private listen(): void {
    this.canvasList.subscribe(() => this.handleCanvasListChange());
    this.components.subscribe(() => this.handleComponentsChange());
  }

  private handleCanvasListChange(): void {
    const { canvases, activeCanvasId } = this.canvasList.getState();
    const existingIds = new Set(canvases.map((canvas) => canvas.id));
    for (const entry of this.entries.values()) {
      if (!existingIds.has(entry.id)) {
        this.closeCanvas(entry);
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

  private closeCanvas(entry: CanvasEntry): void {
    this.entries.delete(entry.id);
    // 页签的模型都挂在画布模型下面，画布模型一销毁它们也跟着销毁
    entry.model
      ?.dispose()
      .catch((error: unknown) => this.logError(`画布 ${entry.id} 没能销毁干净`, error));
    this.changes.notify();
  }

  private handleComponentsChange(): void {
    for (const entry of this.entries.values()) {
      for (const [tabId, content] of entry.tabs) {
        const isRegistered = this.components.get(content.componentId) !== undefined;
        const isMissing = content.status === 'missing-component';
        if (isMissing === isRegistered) {
          this.restartTab(entry, tabId);
        }
      }
    }
  }

  private restartTab(entry: CanvasEntry, tabId: TabId): void {
    const tab = contentTabsOn(entry).find((each) => each.id === tabId);
    this.removeTab(entry, tabId);
    if (tab !== undefined) {
      this.startTab(entry, tab);
    }
  }

  private reconcileTabs(entry: CanvasEntry): void {
    const tabs = contentTabsOn(entry);
    const presentIds = new Set(tabs.map((tab) => tab.id));
    for (const tabId of entry.tabs.keys()) {
      if (!presentIds.has(tabId)) {
        this.removeTab(entry, tabId);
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
      this.setTabContent(entry, tab.id, {
        status: 'missing-component',
        componentId: tab.component,
      });
      return;
    }
    const loading: TabContent = { status: 'loading', componentId: tab.component };
    this.setTabContent(entry, tab.id, loading);
    createModelInstance({
      parent,
      id: tab.id,
      definition: component.model,
      params: tab.params,
    }).then(
      (model) => this.finishTab(entry, { tabId: tab.id, loading, component }, model),
      (error: unknown) => this.failTab(entry, { tabId: tab.id, loading }, error),
    );
  }

  private finishTab(
    entry: CanvasEntry,
    request: { tabId: TabId; loading: TabContent; component: ComponentDefinition },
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
    };
    this.tabFibers.set(model.context.fiber, { canvasId: entry.id, tabId: request.tabId });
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

  private removeTab(entry: CanvasEntry, tabId: TabId): void {
    const content = entry.tabs.get(tabId);
    entry.tabs.delete(tabId);
    if (content?.status === 'ready') {
      this.tabFibers.delete(content.model.context.fiber);
      content.model
        .dispose()
        .catch((error: unknown) => this.logError(`页签 ${tabId} 的模型没能销毁干净`, error));
    }
    this.changes.notify();
  }

  private setTabContent(entry: CanvasEntry, tabId: TabId, content: TabContent): void {
    entry.tabs.set(tabId, content);
    this.changes.notify();
  }

  private updateActivation(entry: CanvasEntry): void {
    const isCanvasActive = this.canvasList.getState().activeCanvasId === entry.id;
    const activeTabs = tabsThatShouldBeActive(entry, isCanvasActive);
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
 * 在 cordis 根上下文上启动工作台：建组件和卡片类型的登记表（`ctx.components`、`ctx.cardTypes`）、
 * 图标栏模型和第一张画布。插件要等这两个服务就绪，声明 `inject: ['components', 'cardTypes']`。
 */
export function startWorkbench(options: WorkbenchOptions): Promise<WorkbenchRuntime> {
  return WorkbenchRuntime.start(options);
}

/**
 * 建客户端的 cordis 根上下文。入口和界面不直接依赖 cordis，经这里拿根，
 * 再用 `root.plugin(插件)` 装插件。
 */
export function createClientRoot(): Context {
  return new Context();
}
