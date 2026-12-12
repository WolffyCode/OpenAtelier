import {
  jsonValueSchema,
  REVEAL_COMMAND,
  type CardId,
  type ComponentDefinition,
  type FocusResult,
  type JsonValue,
  type OpenLocation,
  type OpenRequest,
  type OpenResult,
  type SettingsCardWidth,
  type SettingsDestination,
  type SettingsService,
  type SettingsStep,
  type SettingsTabDefinition,
  type TabId,
} from '@openatelier/sdk';
import { Service, type Context } from 'cordis';
import { createCardId, createTabId } from '../ids.ts';
import { createChangeNotifier } from '../notifier.ts';
import type { ComponentRegistryService } from '../registries/component-registry.ts';
import { declaredOpenOf } from '../routing/jump-rules.ts';
import { isShowing, revealIn } from '../routing/shown-thing.ts';
import type { ComponentHost, MountedComponent } from '../runtime/component-host.ts';
import type { SettingsTabRegistryService } from './settings-tab-registry.ts';

/** 设置里的一张卡：放着哪个组件、什么参数。`contentId` 是它的内容的 id，跟画布上页签的 id 一个用法。 */
export interface SettingsCard {
  readonly id: CardId;
  readonly contentId: TabId;
  readonly component: string;
  readonly params: JsonValue;
}

/** 设置里的一列：多宽，从上到下几张卡。 */
export interface SettingsColumn {
  readonly width: SettingsCardWidth;
  readonly cards: readonly SettingsCard[];
}

/** 设置页现在的样子；没变时是同一个对象。 */
export interface SettingsPageState {
  readonly isOpen: boolean;
  /** 正看着哪个设置页签；一个都没登记、还没打开过时是 `null`。 */
  readonly activeTabId: string | null;
  /** 这个页签开着的卡，从左到右；不含最左边那张列页签的。 */
  readonly columns: readonly SettingsColumn[];
}

type Rejection = Extract<OpenResult, { readonly status: 'rejected' }>;

/** 正看着的页签里往右开了一次的结果：到了哪张卡，或者没开成以及为什么。 */
export type SettingsOpenEvent = { readonly status: 'arrived'; readonly cardId: CardId } | Rejection;

/** 打开过的一个页签：它的定义、开着的卡、起始的样子有几列（Esc 收到这里为止）。 */
interface OpenedTab {
  readonly definition: SettingsTabDefinition;
  columns: readonly SettingsColumn[];
  startingCount: number;
}

type Placement = { readonly status: 'opened' | 'focused'; readonly card: SettingsCard } | Rejection;

const DEFAULT_WIDTH: SettingsCardWidth = 'form';
const CLOSED: SettingsPageState = { isOpen: false, activeTabId: null, columns: [] };

function cardsOf(columns: readonly SettingsColumn[]): readonly SettingsCard[] {
  return columns.flatMap((column) => column.cards);
}

/**
 * 设置页 `ctx.settings` 的实现（需求 0048）：开着没有、正看哪个页签、每个页签开着哪些卡。页签声明的几列一直在，
 * 后来点开的排在它们右边，每次只换掉发起的那张卡右边的。卡的模型挂在内核的组件宿主里（需求 0273），不存，
 * 收掉就没了，也不看画布的只读；刷新页面从头来。
 */
export class SettingsPageService extends Service implements SettingsService {
  private readonly home: Context;
  private readonly tabs: SettingsTabRegistryService;
  private readonly components: ComponentRegistryService;
  private readonly componentHost: ComponentHost;
  /** 开着的卡在组件宿主里挂着的那一份，按内容 id。 */
  private readonly mounted = new Map<TabId, MountedComponent>();
  private readonly openedTabs = new Map<string, OpenedTab>();
  private readonly changes = createChangeNotifier();
  private readonly openListeners = new Set<(event: SettingsOpenEvent) => void>();
  private state = CLOSED;

  constructor(
    ctx: Context,
    registries: {
      readonly tabs: SettingsTabRegistryService;
      readonly components: ComponentRegistryService;
      readonly componentHost: ComponentHost;
    },
  ) {
    super(ctx, 'settings');
    this.home = ctx;
    this.tabs = registries.tabs;
    this.components = registries.components;
    this.componentHost = registries.componentHost;
    this.tabs.subscribe(() => this.handleTabsChange());
  }

  async open(tabId: string, destination: SettingsDestination = {}): Promise<void> {
    const opened = this.openedTab(tabId);
    const { path = [] } = destination;
    const reached = this.follow(opened, path);
    // 没走到头时提示不交出去：它说的是最后那张卡里的事
    const hints = reached.length === path.length ? destination.hints : undefined;
    this.publish({ isOpen: true, activeTabId: tabId });
    const last = reached.at(-1);
    if (last !== undefined) {
      this.emit({ status: 'arrived', cardId: last.id });
      await this.reveal(last, hints ?? null);
      return;
    }
    const startingCards = cardsOf(opened.columns.slice(0, opened.definition.columns.length));
    await Promise.all(
      startingCards.map((card) =>
        hints === undefined
          ? this.componentHost.whenReady(card.contentId)
          : this.reveal(card, hints),
      ),
    );
  }

  /** 打开设置，停在上次看的页签；第一次、或者那个页签没了就停在第一个。 */
  show(): void {
    const activeTabId = this.state.activeTabId ?? this.tabs.first()?.id ?? null;
    if (activeTabId !== null) {
      this.openedTab(activeTabId);
    }
    this.publish({ isOpen: true, activeTabId });
  }

  /** 离开设置：卡都留着，模型暂停。 */
  close(): void {
    if (!this.state.isOpen) {
      return;
    }
    this.publish({ isOpen: false, activeTabId: this.state.activeTabId });
  }

  toggle(): void {
    if (this.state.isOpen) {
      this.close();
    } else {
      this.show();
    }
  }

  /** 收掉正看着的页签里最右边那张后来点开的卡；只剩起始的样子时什么都不做，返回 `false`。 */
  closeLastCard(): boolean {
    const opened = this.activeTab();
    if (opened === undefined || opened.columns.length <= opened.startingCount) {
      return false;
    }
    this.replaceColumns(opened, opened.columns.slice(0, -1));
    this.publish(this.state);
    return true;
  }

  getState(): SettingsPageState {
    return this.state;
  }

  /**
   * 设置里的卡发来的打开请求：在它右边开下一张，等那张的模型建好（或者建失败）再回。
   * @throws（Promise 失败）发起的卡已经收掉了、`target` 不合接收组件的参数 schema 时
   */
  async openNext(sourceId: CardId, request: OpenRequest): Promise<OpenResult> {
    const { opened, card: source } = this.requireCard(sourceId);
    const placement = this.place(opened, source, request);
    if (placement.status === 'rejected') {
      if (placement.reason !== 'no-acceptor') {
        const error = new Error(
          `组件 ${source.component} 的 opens 里没有能在设置里用的 ${request.kind}`,
        );
        this.logError(`设置里的打开请求被拒了：${placement.reason}`, error);
      }
      this.emitIfShown(opened, placement);
      return placement;
    }
    const { status, card } = placement;
    this.publish(this.state);
    this.emitIfShown(opened, { status: 'arrived', cardId: card.id });
    await this.componentHost.whenReady(card.contentId);
    void this.reveal(card, request.hints ?? null);
    return { status, cardId: card.id, tabId: card.contentId };
  }

  /** 这张卡右边开着的是不是这个东西：列表拿它标出当前项。 */
  isOpenNext(sourceId: CardId, step: SettingsStep): boolean {
    const found = this.findCard(sourceId);
    if (found === undefined) {
      return false;
    }
    const next = found.opened.columns[this.nextIndexOf(found.opened, found.card)];
    return next?.cards.some((card) => this.isCardShowing(card, step)) === true;
  }

  /** `ctx.open.locate`：发起的卡所在的页签里，已经显示着这个东西的卡。 */
  locate(sourceId: CardId, step: SettingsStep): OpenLocation[] {
    return cardsOf(this.requireCard(sourceId).opened.columns)
      .filter((card) => this.isCardShowing(card, step))
      .map((card) => ({ cardId: card.id, tabId: card.contentId }));
  }

  /** `ctx.open.focus`：让界面露出发起的卡所在页签里的一张卡。 */
  focus(sourceId: CardId, location: OpenLocation): FocusResult {
    const { opened } = this.requireCard(sourceId);
    const hasCard = cardsOf(opened.columns).some(
      (card) => card.id === location.cardId && card.contentId === location.tabId,
    );
    if (!hasCard) {
      return { status: 'rejected', reason: 'not-found' };
    }
    this.emitIfShown(opened, { status: 'arrived', cardId: location.cardId });
    return { status: 'focused', ...location };
  }

  /** 设置页的样子、哪张卡的内容变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 正看着的页签里往右开了（含被拒的）之后调 `listener`：界面据此把卡露出来；返回取消订阅的函数。 */
  subscribeOpens(listener: (event: SettingsOpenEvent) => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  private activeTab(): OpenedTab | undefined {
    const { activeTabId } = this.state;
    return activeTabId === null ? undefined : this.openedTabs.get(activeTabId);
  }

  // 第一次看到这个页签时照它写的摆卡
  private openedTab(tabId: string): OpenedTab {
    const existing = this.openedTabs.get(tabId);
    if (existing !== undefined) {
      return existing;
    }
    const definition = this.tabs.get(tabId);
    if (definition === undefined) {
      throw new Error(`没有设置页签 ${tabId}`);
    }
    const columns = definition.columns.map(({ width, components }) => ({
      width,
      cards: components.map((component) => this.createCard(component, {})),
    }));
    const opened: OpenedTab = { definition, columns, startingCount: columns.length };
    this.openedTabs.set(tabId, opened);
    this.follow(opened, this.initialPathOf(definition));
    opened.startingCount = opened.columns.length;
    return opened;
  }

  private initialPathOf(definition: SettingsTabDefinition): readonly SettingsStep[] {
    try {
      return definition.initialPath?.() ?? [];
    } catch (error) {
      this.logError(`设置页签 ${definition.id} 的 initialPath 出错了`, error);
      return [];
    }
  }

  private createCard(component: string, params: JsonValue): SettingsCard {
    const card = { id: createCardId(), contentId: createTabId(), component, params };
    // 设置里的卡不对着哪台主机，跟没记主机的页签一样只起前端部分（需求 0255）
    const mounted = this.componentHost.mount({
      tabId: card.contentId,
      componentId: component,
      params,
      host: {
        open: {
          request: (request) => this.openNext(card.id, request),
          locate: (kind, target) => this.locate(card.id, { kind, target }),
          focus: async (cardId, tabId) => this.focus(card.id, { cardId, tabId }),
        },
      },
    });
    this.mounted.set(card.contentId, mounted);
    return card;
  }

  /** 照一串打开请求依次往右开，返回走到的每一张；走不通就停下、记日志。 */
  private follow(opened: OpenedTab, path: readonly SettingsStep[]): readonly SettingsCard[] {
    const reached: SettingsCard[] = [];
    for (const step of path) {
      const last = reached.at(-1);
      const candidates =
        last === undefined
          ? cardsOf(opened.columns.slice(0, opened.definition.columns.length))
          : [last];
      try {
        reached.push(this.advance(opened, candidates, step));
      } catch (error) {
        this.logError(`设置页签 ${opened.definition.id} 走不到 ${step.kind}`, error);
        break;
      }
    }
    return reached;
  }

  /** 从 `candidates` 里声明了这种场景的那张卡往右开一步。 @throws 开不了时 */
  private advance(
    opened: OpenedTab,
    candidates: readonly SettingsCard[],
    step: SettingsStep,
  ): SettingsCard {
    const source = candidates.findLast((card) => this.ruleOf(card, step.kind)?.target === 'next');
    if (source === undefined) {
      throw new Error(`没有卡声明会在设置里打开 ${step.kind}`);
    }
    const placement = this.place(opened, source, step);
    if (placement.status === 'rejected') {
      throw new Error(`打不开 ${step.kind}：${placement.reason}`);
    }
    return placement.card;
  }

  private ruleOf(card: SettingsCard, kind: string) {
    return declaredOpenOf(this.components.get(card.component)?.opens ?? {}, kind);
  }

  /** 在发起的卡右边摆上要打开的东西；已经是同一个就不动。只摆，不通知。 */
  private place(opened: OpenedTab, source: SettingsCard, request: SettingsStep): Placement {
    const rule = this.ruleOf(source, request.kind);
    if (rule === undefined) {
      return { status: 'rejected', reason: 'undeclared-kind' };
    }
    if (rule.target !== 'next') {
      return { status: 'rejected', reason: 'wrong-place' };
    }
    const [acceptor] = this.components.acceptorsOf(request.kind);
    if (acceptor === undefined) {
      return { status: 'rejected', reason: 'no-acceptor' };
    }
    const nextIndex = this.nextIndexOf(opened, source);
    const current = opened.columns[nextIndex]?.cards[0];
    if (current?.component === acceptor.id && this.isCardShowing(current, request)) {
      return { status: 'focused', card: current };
    }
    const card = this.createCard(acceptor.id, normalizedTarget(acceptor, request.target));
    const column = { width: rule.width ?? DEFAULT_WIDTH, cards: [card] };
    this.replaceColumns(opened, [...opened.columns.slice(0, nextIndex), column]);
    return { status: 'opened', card };
  }

  // 页签声明的几列一直在：从靠左的那列点开，也排在它们全部的右边
  private nextIndexOf(opened: OpenedTab, source: SettingsCard): number {
    const sourceIndex = opened.columns.findIndex((column) => column.cards.includes(source));
    return Math.max(sourceIndex + 1, opened.definition.columns.length);
  }

  private replaceColumns(opened: OpenedTab, columns: readonly SettingsColumn[]): void {
    const kept = new Set(cardsOf(columns));
    const dropped = cardsOf(opened.columns).filter((card) => !kept.has(card));
    opened.columns = columns;
    dropped.forEach((card) => this.drop(card));
  }

  private isCardShowing(card: SettingsCard, step: SettingsStep): boolean {
    const component = this.components.get(card.component);
    if (component?.accepts.includes(step.kind) !== true) {
      return false;
    }
    const content = this.componentHost.content(card.contentId);
    const shown = { id: card.contentId, component, params: card.params, content };
    return isShowing(shown, step.target, (message, error) => this.logError(message, error));
  }

  private findCard(
    cardId: CardId,
  ): { readonly opened: OpenedTab; readonly card: SettingsCard } | undefined {
    for (const opened of this.openedTabs.values()) {
      const card = cardsOf(opened.columns).find((each) => each.id === cardId);
      if (card !== undefined) {
        return { opened, card };
      }
    }
    return undefined;
  }

  private requireCard(cardId: CardId): {
    readonly opened: OpenedTab;
    readonly card: SettingsCard;
  } {
    const found = this.findCard(cardId);
    if (found === undefined) {
      throw new Error('发起打开请求的那张设置卡已经收掉了');
    }
    return found;
  }

  private async reveal(card: SettingsCard, hints: JsonValue): Promise<void> {
    const model = await this.componentHost.whenReady(card.contentId);
    const component = this.components.get(card.component);
    const canReveal =
      component !== undefined && Object.hasOwn(component.model.commands, REVEAL_COMMAND);
    if (model !== undefined && canReveal) {
      await revealIn(model, { target: card.params, hints }, (message, error) =>
        this.logError(message, error),
      );
    }
  }

  // 页签跟着插件走了：它的卡都收掉；正看着的就回到第一个
  private handleTabsChange(): void {
    for (const [tabId, opened] of this.openedTabs) {
      if (this.tabs.get(tabId) !== opened.definition) {
        this.openedTabs.delete(tabId);
        cardsOf(opened.columns).forEach((card) => this.drop(card));
      }
    }
    const { isOpen, activeTabId } = this.state;
    const isActiveKept = activeTabId !== null && this.tabs.get(activeTabId) !== undefined;
    this.state = { isOpen, activeTabId: isActiveKept ? activeTabId : null, columns: [] };
    if (isOpen) {
      this.show();
    }
  }

  private publish(next: Pick<SettingsPageState, 'isOpen' | 'activeTabId'>): void {
    const { isOpen, activeTabId } = next;
    const columns = activeTabId === null ? [] : (this.openedTabs.get(activeTabId)?.columns ?? []);
    this.state = { isOpen, activeTabId, columns };
    const visibleIds = new Set((isOpen ? cardsOf(columns) : []).map((card) => card.contentId));
    this.mounted.forEach((mounted, contentId) => mounted.setActive(visibleIds.has(contentId)));
    this.changes.notify();
  }

  // 收掉一张卡：撤掉它的模型
  private drop(card: SettingsCard): void {
    this.mounted.get(card.contentId)?.release('closed');
    this.mounted.delete(card.contentId);
  }

  private emitIfShown(opened: OpenedTab, event: SettingsOpenEvent): void {
    if (this.state.isOpen && this.activeTab() === opened) {
      this.emit(event);
    }
  }

  private emit(event: SettingsOpenEvent): void {
    this.openListeners.forEach((listener) => listener(event));
  }

  private logError(message: string, error: unknown): void {
    this.home.logger('settings').error(message, error);
  }
}

// 规范化后的参数跟画布上页签的参数一样，都是能存成 JSON 的值
function normalizedTarget(acceptor: ComponentDefinition, target: JsonValue): JsonValue {
  return jsonValueSchema.parse(acceptor.model.params.parse(target));
}
