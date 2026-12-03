import { MIN_CARD_SIZE, type CardId, type GridSize, type TabId } from '@openatelier/sdk';
import { createCardId, createTabId } from '../ids.ts';
import { isFree, PIN_MAX_COLS, type GridCell, type GridRect } from '../layout/grid.ts';
import {
  fillScreenRect,
  pinSpot,
  placeNewCard,
  scrollShiftForZoneChange,
  unpinnedRect,
} from '../layout/placement.ts';
import {
  rectsBesides,
  requireCard,
  requireTab,
  scrollRectsOf,
  scrollViewOf,
  zoneColumnCount,
  type CanvasState,
  type CardState,
  type NewTab,
} from './canvas-state.ts';

// 画布模型每条命令的纯逻辑：输入旧状态，返回新状态；放不下、找不到时抛错，状态不动。

/** 新建卡片的输入。 */
export interface CreateCardInput {
  readonly tab: NewTab;
  readonly size: GridSize;
  /** 右键点的那一格（滚动画布坐标）；没有就在当前这一屏里找空位。 */
  readonly at?: GridCell | undefined;
  /** 滚动画布当前看到的第一列。 */
  readonly viewCol: number;
}

/** 页签挪到哪：别的卡（或自己这张卡的第 index 个），或者拖出来变成一张新卡。 */
export type TabDestination =
  | { readonly kind: 'card'; readonly cardId: CardId; readonly index?: number | undefined }
  | { readonly kind: 'new-card'; readonly rect: GridRect };

/** 固定或取消固定的结果。 */
export type PinStatus = 'pinned' | 'unpinned' | 'zone-full';

/** 一条命令执行完的新状态，以及命令的输出。 */
export interface CommandResult<Output> {
  readonly state: CanvasState;
  readonly output: Output;
}

function newTabState(tab: NewTab): {
  readonly id: TabId;
  readonly component: string;
  readonly params: NewTab['params'];
} {
  return { id: createTabId(), component: tab.component, params: tab.params };
}

function replaceCard(state: CanvasState, card: CardState): CanvasState {
  return { ...state, cards: state.cards.map((each) => (each.id === card.id ? card : each)) };
}

function withoutCard(state: CanvasState, cardId: CardId): CanvasState {
  const maximizedCardId = state.maximizedCardId === cardId ? null : state.maximizedCardId;
  return { ...state, cards: state.cards.filter((card) => card.id !== cardId), maximizedCardId };
}

/** 改布局的命令都要告诉画布「视口此刻看到的是第几列」：模型里记的滚动位置落后一拍。 */
export interface ViewColumn {
  readonly viewCol: number;
}

/** 画布上只剩一张没固定的卡时，它铺满当前这一屏。 */
export function fillLoneScrollCard(state: CanvasState): CanvasState {
  const scrollCards = state.cards.filter((card) => !card.isPinned);
  const [loneCard] = scrollCards;
  if (scrollCards.length !== 1 || loneCard === undefined) {
    return state;
  }
  const rect = fillScreenRect(scrollViewOf(state.cards, state.scrollCol));
  return replaceCard(state, { ...loneCard, rect });
}

function assertFits(rect: GridRect, others: readonly GridRect[], rightLimit: number): void {
  const isBigEnough = rect.w >= MIN_CARD_SIZE.w && rect.h >= MIN_CARD_SIZE.h;
  const isWithinLimit = rect.col + rect.w <= rightLimit;
  if (!isBigEnough || !isWithinLimit || !isFree(rect, others)) {
    throw new Error(`这里放不下：${JSON.stringify(rect)}`);
  }
}

/** 新建一张卡，里面一个页签。 */
export function createCard(
  state: CanvasState,
  input: CreateCardInput,
): CommandResult<{ cardId: CardId; tabId: TabId }> {
  const rect = placeNewCard({
    preferred: input.size,
    at: input.at,
    others: scrollRectsOf(state.cards),
    view: scrollViewOf(state.cards, input.viewCol),
  });
  const tab = newTabState(input.tab);
  const card: CardState = {
    id: createCardId(),
    rect,
    isPinned: false,
    tabs: [tab],
    activeTabId: tab.id,
  };
  const next = fillLoneScrollCard({
    ...state,
    scrollCol: input.viewCol,
    cards: [...state.cards, card],
  });
  return { state: next, output: { cardId: card.id, tabId: tab.id } };
}

/** 把没固定的卡挪到 `rect`。 @throws 卡是固定的，或者那里放不下时 */
export function moveCard(state: CanvasState, cardId: CardId, rect: GridRect): CanvasState {
  const card = requireCard(state, cardId);
  if (card.isPinned) {
    throw new Error('固定的卡不能拖动，先取消固定');
  }
  assertFits(rect, rectsBesides(state.cards, card), Number.POSITIVE_INFINITY);
  return replaceCard(state, { ...card, rect });
}

/** 把卡缩放成 `rect`。 @throws 那里放不下、小于最小尺寸、固定的卡超出固定区时 */
export function resizeCard(state: CanvasState, cardId: CardId, rect: GridRect): CanvasState {
  const card = requireCard(state, cardId);
  const rightLimit = card.isPinned ? PIN_MAX_COLS : Number.POSITIVE_INFINITY;
  assertFits(rect, rectsBesides(state.cards, card), rightLimit);
  return replaceCard(state, { ...card, rect });
}

// 固定区变宽、变窄时滚动画布的左边跟着移动；滚动位置同步移动同样的列数，其他卡在屏幕上就不动
function scrollColKeepingCardsInPlace(
  viewCol: number,
  zoneColsBefore: number,
  zoneColsAfter: number,
): number {
  return Math.max(0, viewCol + scrollShiftForZoneChange({ zoneColsBefore, zoneColsAfter }));
}

/**
 * 跑一次改布局的操作，顺带把滚动位置理顺：先认定视口看到的是第 `viewCol` 列（模型里记的落后一拍），
 * 操作让固定区变宽变窄时跟着挪，有卡消失时剩下的唯一一张铺满当前这一屏。
 * 卡没消失就不铺满：用户自己缩小了唯一那张卡后，调页签顺序不该把它又撑大。
 */
function changeLayout(
  state: CanvasState,
  viewCol: number,
  change: (seen: CanvasState) => CanvasState,
): CanvasState {
  const zoneColsBefore = zoneColumnCount(state.cards);
  const changed = change({ ...state, scrollCol: viewCol });
  const zoneColsAfter = zoneColumnCount(changed.cards);
  const scrolled = {
    ...changed,
    scrollCol: scrollColKeepingCardsInPlace(viewCol, zoneColsBefore, zoneColsAfter),
  };
  return changed.cards.length < state.cards.length ? fillLoneScrollCard(scrolled) : scrolled;
}

/** 关掉一张卡，连同里面所有页签。 */
export function closeCard(
  state: CanvasState,
  input: ViewColumn & { readonly cardId: CardId },
): CanvasState {
  requireCard(state, input.cardId);
  return changeLayout(state, input.viewCol, (seen) => withoutCard(seen, input.cardId));
}

function pin(state: CanvasState, card: CardState, viewCol: number): CommandResult<PinStatus> {
  const spot = pinSpot({
    rect: card.rect,
    pinnedOthers: rectsBesides(state.cards, { ...card, isPinned: true }),
  });
  if (spot === undefined) {
    return { state, output: 'zone-full' };
  }
  const pinned = replaceCard(state, { ...card, rect: spot, isPinned: true });
  const scrollCol = scrollColKeepingCardsInPlace(
    viewCol,
    zoneColumnCount(state.cards),
    zoneColumnCount(pinned.cards),
  );
  return { state: { ...pinned, scrollCol, maximizedCardId: null }, output: 'pinned' };
}

function unpin(state: CanvasState, card: CardState, viewCol: number): CommandResult<PinStatus> {
  const others = state.cards.filter((other) => other.id !== card.id);
  const zoneColsAfter = zoneColumnCount(others);
  const scrollCol = scrollColKeepingCardsInPlace(
    viewCol,
    zoneColumnCount(state.cards),
    zoneColsAfter,
  );
  const rect = unpinnedRect({
    rect: card.rect,
    zoneColsAfter,
    view: scrollViewOf(others, scrollCol),
    scrollOthers: scrollRectsOf(others),
  });
  const unpinned = replaceCard(
    { ...state, scrollCol, maximizedCardId: null },
    { ...card, rect, isPinned: false },
  );
  return { state: fillLoneScrollCard(unpinned), output: 'unpinned' };
}

/** 固定或取消固定一张卡，同时还原放大；固定区放不下时返回 `zone-full`，状态不动。 */
export function setCardPinned(
  state: CanvasState,
  input: { readonly cardId: CardId; readonly isPinned: boolean; readonly viewCol: number },
): CommandResult<PinStatus> {
  const card = requireCard(state, input.cardId);
  if (card.isPinned === input.isPinned) {
    return { state, output: card.isPinned ? 'pinned' : 'unpinned' };
  }
  if (input.isPinned) {
    return pin(state, card, input.viewCol);
  }
  return unpin(state, card, input.viewCol);
}

/** 放大一张卡（`null` 表示还原）。 */
export function maximizeCard(state: CanvasState, cardId: CardId | null): CanvasState {
  if (cardId !== null) {
    requireCard(state, cardId);
  }
  return { ...state, maximizedCardId: cardId };
}

/** 把整张卡并进另一张卡：页签都挪过去，当前页签取被拖的卡原来的当前页签。 */
export function mergeCards(
  state: CanvasState,
  input: ViewColumn & { readonly sourceCardId: CardId; readonly targetCardId: CardId },
): CanvasState {
  const source = requireCard(state, input.sourceCardId);
  const target = requireCard(state, input.targetCardId);
  if (source.id === target.id) {
    throw new Error('不能把卡并进它自己');
  }
  const merged: CardState = {
    ...target,
    tabs: [...target.tabs, ...source.tabs],
    activeTabId: source.activeTabId,
  };
  return changeLayout(state, input.viewCol, (seen) =>
    withoutCard(replaceCard(seen, merged), source.id),
  );
}

/** 在卡里新增一个页签并切过去。 */
export function addTab(
  state: CanvasState,
  cardId: CardId,
  tab: NewTab,
): CommandResult<{ tabId: TabId }> {
  const card = requireCard(state, cardId);
  const newTab = newTabState(tab);
  const next = replaceCard(state, {
    ...card,
    tabs: [...card.tabs, newTab],
    activeTabId: newTab.id,
  });
  return { state: next, output: { tabId: newTab.id } };
}

function takeTabOut(state: CanvasState, tabId: TabId): CanvasState {
  const { card, index } = requireTab(state, tabId);
  const tabs = card.tabs.filter((tab) => tab.id !== tabId);
  const neighbor = tabs[index] ?? tabs[index - 1];
  if (neighbor === undefined) {
    return withoutCard(state, card.id);
  }
  const activeTabId = card.activeTabId === tabId ? neighbor.id : card.activeTabId;
  return replaceCard(state, { ...card, tabs, activeTabId });
}

/** 关掉一个页签；卡里最后一个页签关掉，卡也一起关掉。 */
export function closeTab(
  state: CanvasState,
  input: ViewColumn & { readonly tabId: TabId },
): CanvasState {
  requireTab(state, input.tabId);
  return changeLayout(state, input.viewCol, (seen) => takeTabOut(seen, input.tabId));
}

/** 切到某个页签。 */
export function activateTab(state: CanvasState, tabId: TabId): CanvasState {
  const { card } = requireTab(state, tabId);
  return replaceCard(state, { ...card, activeTabId: tabId });
}

function insertTab(
  state: CanvasState,
  destination: { cardId: CardId; index?: number | undefined },
  tab: CardState['tabs'][number],
): CanvasState {
  const target = requireCard(state, destination.cardId);
  const index = Math.min(Math.max(destination.index ?? target.tabs.length, 0), target.tabs.length);
  return replaceCard(state, {
    ...target,
    tabs: target.tabs.toSpliced(index, 0, tab),
    activeTabId: tab.id,
  });
}

/**
 * 挪动页签：换到别的卡、在自己的卡里调顺序、拖出来变成新卡。页签 id 不变，所以它的模型还是同一个实例。
 * @throws 目标卡不存在、新卡的位置放不下时
 */
export function moveTab(
  state: CanvasState,
  input: ViewColumn & { readonly tabId: TabId; readonly to: TabDestination },
): CanvasState {
  const { tabId, to } = input;
  const { card, index } = requireTab(state, tabId);
  const tab = card.tabs[index];
  if (tab === undefined) {
    throw new Error(`画布上没有页签 ${tabId}`);
  }
  const isSameCard = to.kind === 'card' && to.cardId === card.id;
  if (isSameCard && card.tabs.length === 1) {
    return state;
  }
  if (to.kind === 'card' && !isSameCard) {
    requireCard(state, to.cardId);
  }
  if (to.kind === 'new-card') {
    // 先校验再改：放不下时状态一点都不动
    assertFits(to.rect, scrollRectsOf(takeTabOut(state, tabId).cards), Number.POSITIVE_INFINITY);
  }
  return changeLayout(state, input.viewCol, (seen) => {
    const removed = takeTabOut(seen, tabId);
    if (to.kind === 'card') {
      return insertTab(removed, to, tab);
    }
    const newCard: CardState = {
      id: createCardId(),
      rect: to.rect,
      isPinned: false,
      tabs: [tab],
      activeTabId: tab.id,
    };
    return { ...removed, cards: [...removed.cards, newCard] };
  });
}
