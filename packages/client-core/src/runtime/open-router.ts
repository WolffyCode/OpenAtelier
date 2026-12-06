import {
  REVEAL_COMMAND,
  type CanvasId,
  type CardId,
  type ComponentDefinition,
  type FocusResult,
  type GridSize,
  type JsonValue,
  type OpenLocation,
  type OpenRequest,
  type OpenResult,
  type TabId,
} from '@openatelier/sdk';
import type { Fiber } from 'cordis';
import type { canvasModel } from '../models/canvas-model.ts';
import {
  contentTabSchema,
  requireContentTab,
  type CanvasState,
  type ContentTabState,
} from '../models/canvas-state.ts';
import type { ModelInstance, ModelInstanceOf } from '../models/model-instance.ts';
import type { CardTypeRegistryService } from '../registries/card-type-registry.ts';
import type { ComponentRegistryService } from '../registries/component-registry.ts';
import { factoryRuleOf } from '../routing/jump-rules.ts';
import type { OpenDelivery } from '../routing/open-delivery.ts';
import { isSameJson } from '../routing/same-thing.ts';
import type { TabContent } from './tab-content.ts';

/** 打开请求是哪个页签发起的：它在哪张画布上。 */
export interface TabSource {
  readonly canvasId: CanvasId;
  readonly tabId: TabId;
}

/** 一次打开的结果，交给界面做到达提示、提示点、提示条：哪张画布上、哪个页签、打开哪种场景。 */
export type OpenEvent = {
  readonly canvasId: CanvasId;
  readonly sourceTabId: TabId;
  readonly kind: string;
} & (
  | OpenDelivery
  | {
      readonly status: 'rejected';
      readonly reason: 'no-acceptor' | 'undeclared-kind' | 'read-only';
    }
);

/** `ctx.open.focus` 切过去了：界面把这张卡滚进视口、闪一下。不放进 {@link OpenEvent}，那是给到达提示的连线用的。 */
export interface FocusEvent {
  readonly canvasId: CanvasId;
  readonly cardId: CardId;
  readonly tabId: TabId;
}

/** 打开路由要从工作台运行时拿的东西。 */
export interface OpenRouterHost {
  readonly components: ComponentRegistryService;
  readonly cardTypes: CardTypeRegistryService;
  /** 这个 fiber 是不是某个页签模型的 fiber；是的话它在哪。 */
  tabOfFiber(fiber: Fiber): TabSource | undefined;
  canvas(canvasId: CanvasId): ModelInstanceOf<typeof canvasModel> | undefined;
  tabContent(tabId: TabId): TabContent | undefined;
  /** 这张画布的视口此刻看到的第一列：模型里记的滚动位置落后一拍。 */
  viewColOf(canvasId: CanvasId): number;
  /** 等页签的模型建好；建不起来、页签没了时得到 `undefined`。 */
  whenTabReady(tabId: TabId): Promise<ModelInstance | undefined>;
  /** 这个页面现在是不是只读（需求 0004）：只读时打开请求直接被拒。 */
  isReadOnly(): boolean;
  logError(message: string, error: unknown): void;
}

// 接收组件没有卡片类型时新开的卡用这个大小：跟新建卡片的默认一样
const FALLBACK_CARD_SIZE: GridSize = { w: 8, h: 8 };

// 从调用方的 fiber 往上找，第一个页签模型的 fiber 就是发起的页签；组件不能自报来源
function findSource(fiber: Fiber, host: OpenRouterHost): TabSource | undefined {
  const source = host.tabOfFiber(fiber);
  if (source !== undefined) {
    return source;
  }
  const parent = fiber.parent.fiber;
  return parent === fiber ? undefined : findSource(parent, host);
}

/**
 * 打开路由：`ctx.open` 的实现（需求 0003「解析和投递」、0034）。认出发起的页签，查它的组件有没有声明这种场景、
 * 有没有组件能接，按 identity 找出画布上已经显示着这个东西的页签，交给画布模型的 `openFromTab` 投递，
 * 再调目标模型的 `reveal`。`locate`、`focus` 用同一套来源和 identity，范围是发起页签那张画布。
 */
export class OpenRouter {
  private readonly host: OpenRouterHost;
  private readonly openListeners = new Set<(event: OpenEvent) => void>();
  private readonly focusListeners = new Set<(event: FocusEvent) => void>();

  constructor(host: OpenRouterHost) {
    this.host = host;
  }

  /**
   * 处理一次打开请求；`fiber` 是调用方所在的 fiber。打开了的，等接收页签的模型建好（或者建失败）再回。
   * @throws（Promise 失败）认不出发起的页签、`target` 不合接收组件的参数 schema、投递的命令失败时
   */
  async request(fiber: Fiber, request: OpenRequest): Promise<OpenResult> {
    const { source, canvas } = this.requireSource(fiber);
    const { kind } = request;
    const about = { canvasId: source.canvasId, sourceTabId: source.tabId, kind };
    // 只读的页面什么都不写：不新开卡、不新增页签、也不改任何规则和固定目标（需求 0004）
    if (this.host.isReadOnly()) {
      return this.reject({ ...about, status: 'rejected', reason: 'read-only' });
    }
    const sourceTab = requireContentTab(canvas.getState(), source.tabId);
    const factory = factoryRuleOf(this.host.components.get(sourceTab.component)?.opens ?? {}, kind);
    if (factory === undefined) {
      const error = new Error(`组件 ${sourceTab.component} 没在 opens 里声明会打开 ${kind}`);
      this.host.logError(`页签 ${source.tabId} 的打开请求被拒了`, error);
      return this.reject({ ...about, status: 'rejected', reason: 'undeclared-kind' });
    }
    const [acceptor] = this.host.components.acceptorsOf(kind);
    if (acceptor === undefined) {
      return this.reject({ ...about, status: 'rejected', reason: 'no-acceptor' });
    }
    const tab = contentTabSchema.parse({
      kind: 'content',
      component: acceptor.id,
      params: acceptor.model.params.parse(request.target),
    });
    const delivery = await canvas.dispatch('openFromTab', {
      sourceTabId: source.tabId,
      kind,
      factory,
      tab,
      size: this.host.cardTypes.findByComponent(acceptor.id)?.defaultSize ?? FALLBACK_CARD_SIZE,
      showingTabIds: this.locationsShowing(canvas.getState(), request).map(({ tabId }) => tabId),
      placement: request.placement,
      viewCol: this.host.viewColOf(source.canvasId),
    });
    this.emit({ ...about, ...delivery });
    // 等接收页签的模型建好再回：调用方拿到结果就能放手交给它的东西（比如刚建的对话草稿），对方已经接住了。
    // 建不起来也照样回，打开本身是成功的
    const model = await this.host.whenTabReady(delivery.tabId);
    if (model !== undefined) {
      // 交代提示（比如跳到第几行）不影响打开的结果，它自己的错误记日志
      void this.reveal(model, { target: tab.params, hints: request.hints ?? null });
    }
    return { status: delivery.status, cardId: delivery.cardId, tabId: delivery.tabId };
  }

  /**
   * 发起页签那张画布上已经显示着这个东西的页签；`fiber` 是调用方所在的 fiber。只是读：不看 `opens` 声明，只读也照常。
   * @throws 认不出发起的页签时
   */
  locate(fiber: Fiber, request: Pick<OpenRequest, 'kind' | 'target'>): OpenLocation[] {
    const { canvas } = this.requireSource(fiber);
    return this.locationsShowing(canvas.getState(), request);
  }

  /**
   * 切到发起页签那张画布上的一个页签，别的卡放大着先还原，再通知界面滚过去、闪一下；`fiber` 是调用方所在的 fiber。
   * @throws（Promise 失败）认不出发起的页签、切换的命令失败时
   */
  async focus(fiber: Fiber, location: OpenLocation): Promise<FocusResult> {
    const { source, canvas } = this.requireSource(fiber);
    if (this.host.isReadOnly()) {
      return { status: 'rejected', reason: 'read-only' };
    }
    const card = canvas.getState().cards.find((each) => each.id === location.cardId);
    const hasTab = card?.tabs.some((tab) => tab.id === location.tabId) === true;
    if (!hasTab) {
      return { status: 'rejected', reason: 'not-found' };
    }
    await canvas.dispatch('focusTab', { tabId: location.tabId });
    const event: FocusEvent = { canvasId: source.canvasId, ...location };
    this.focusListeners.forEach((listener) => listener(event));
    return { status: 'focused', ...location };
  }

  /** 每次打开（含被拒的）之后调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: (event: OpenEvent) => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  /** 每次 `focus` 切过去之后调 `listener`（被拒的不调）；返回取消订阅的函数。 */
  subscribeFocus(listener: (event: FocusEvent) => void): () => void {
    this.focusListeners.add(listener);
    return () => this.focusListeners.delete(listener);
  }

  private requireSource(fiber: Fiber): {
    source: TabSource;
    canvas: ModelInstanceOf<typeof canvasModel>;
  } {
    const source = findSource(fiber, this.host);
    const canvas = source === undefined ? undefined : this.host.canvas(source.canvasId);
    if (source === undefined || canvas === undefined) {
      throw new Error('认不出打开请求是哪个页签发起的：ctx.open 要在页签的模型里、模型建好之后用');
    }
    return { source, canvas };
  }

  private reject(event: OpenEvent & { readonly status: 'rejected' }): OpenResult {
    this.emit(event);
    return { status: 'rejected', reason: event.reason };
  }

  private emit(event: OpenEvent): void {
    this.openListeners.forEach((listener) => listener(event));
  }

  private locationsShowing(
    state: CanvasState,
    request: Pick<OpenRequest, 'kind' | 'target'>,
  ): OpenLocation[] {
    return state.cards.flatMap((card) =>
      card.tabs.flatMap((tab) => {
        if (tab.kind !== 'content') {
          return [];
        }
        const component = this.host.components.get(tab.component);
        const isCandidate = component?.accepts.includes(request.kind) === true;
        return isCandidate && this.isShowing(tab, component, request.target)
          ? [{ cardId: card.id, tabId: tab.id }]
          : [];
      }),
    );
  }

  // 两边都按这个组件的 params schema 规范化再比；模型还没建好的页签用它打开时的参数比
  private isShowing(
    tab: ContentTabState,
    component: ComponentDefinition,
    target: JsonValue,
  ): boolean {
    const shown = component.model.params.safeParse(this.identityOf(tab, component));
    const wanted = component.model.params.safeParse(target);
    return shown.success && wanted.success && isSameJson(shown.data, wanted.data);
  }

  private identityOf(tab: ContentTabState, component: ComponentDefinition): unknown {
    const content = this.host.tabContent(tab.id);
    const { identity } = component.model;
    if (content?.status !== 'ready' || identity === undefined) {
      return tab.params;
    }
    try {
      return identity(content.model.getState());
    } catch (error) {
      // 算不出来就当作「不是同一个东西」，大不了多开一个页签
      this.host.logError(`页签 ${tab.id} 的 identity 出错了`, error);
      return undefined;
    }
  }

  private async reveal(
    model: ModelInstance,
    input: { target: JsonValue; hints: JsonValue },
  ): Promise<void> {
    try {
      await model.dispatch(REVEAL_COMMAND, input);
    } catch (error) {
      this.host.logError(`页签 ${model.id} 的 ${REVEAL_COMMAND} 出错了`, error);
    }
  }
}
