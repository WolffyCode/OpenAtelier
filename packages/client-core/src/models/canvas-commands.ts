import type { CardId, GridSize, TabId } from '@openatelier/sdk';
import { createCardId, createTabId } from '../ids.ts';
import { placeBeside, placeInView, placeNear } from '../layout/placement.ts';
import {
  cardPixelSize,
  isSameRect,
  type Camera,
  type CanvasView,
  type CellSize,
  type WorldPoint,
  type WorldRect,
} from '../layout/world.ts';
import {
  BLANK_CARD_SIZE,
  requireCard,
  requireTab,
  TAB_ALIAS_MAX_LENGTH,
  topZOf,
  updateContentTab,
  type CanvasState,
  type CardState,
  type NewContentTab,
  type NewTab,
  type TabState,
} from './canvas-state.ts';

// 画布模型每条命令的纯逻辑：输入旧状态，返回新状态；找不到时抛错，状态不动。
// 无限画布上改位置、改大小都只动这一张卡，不挤别的卡（需求 0186）。

/** 新卡放在哪张卡的哪一边（⌘D 右边、⇧⌘D 下面）。 */
export interface BesideCard {
  readonly cardId: CardId;
  readonly side: 'right' | 'bottom';
}

/**
 * 新建一张卡：里面的页签、想要的大小（格子），以及放在哪：`beside` 一张卡旁边、`at` 右键点的地方，都不给就在眼前找空位。
 * `view` 是画布此刻看到的样子：格子按它换成像素，「眼前」也是它。
 */
export interface CreateCardInput {
  readonly tab: NewTab;
  readonly size: GridSize;
  readonly view: CanvasView;
  readonly at?: WorldPoint | undefined;
  readonly beside?: BesideCard | undefined;
}

/** 页签挪到哪：别的卡（或自己这张卡的第 index 个），或者拖出来变成一张新卡放在 `rect`。 */
export type TabDestination =
  | { readonly kind: 'card'; readonly cardId: CardId; readonly index?: number | undefined }
  | { readonly kind: 'new-card'; readonly rect: WorldRect };

/** 一条命令执行完的新状态，以及命令的输出。 */
export interface CommandResult<Output> {
  readonly state: CanvasState;
  readonly output: Output;
}

function newTabState(tab: NewTab): TabState {
  return { id: createTabId(), ...tab };
}

function replaceCard(state: CanvasState, card: CardState): CanvasState {
  return { ...state, cards: state.cards.map((each) => (each.id === card.id ? card : each)) };
}

function withoutCard(state: CanvasState, cardId: CardId): CanvasState {
  const maximizedCardId = state.maximizedCardId === cardId ? null : state.maximizedCardId;
  return { ...state, cards: state.cards.filter((card) => card.id !== cardId), maximizedCardId };
}

/** 一张新卡，排在最上面。 */
function withNewCard(state: CanvasState, card: Omit<CardState, 'z'>): CanvasState {
  return { ...state, cards: [...state.cards, { ...card, z: topZOf(state.cards) + 1 }] };
}

function newCardRect(state: CanvasState, input: CreateCardInput): WorldRect {
  const size = cardPixelSize(input.size, input.view.cell);
  const others = state.cards.map((card) => card.rect);
  if (input.beside !== undefined) {
    const source = requireCard(state, input.beside.cardId);
    return placeBeside({ size, others, source: source.rect, side: input.beside.side });
  }
  if (input.at !== undefined) {
    return placeNear({ size, others, at: input.at });
  }
  return placeInView({ size, others, viewport: input.view.viewport });
}

/**
 * 新建一张卡，里面一个页签，排在最上面。自动找的位置不盖住别的卡（规矩见 `layout/placement.ts`）。
 * @throws `beside` 指的卡不在画布上时
 */
export function createCard(
  state: CanvasState,
  input: CreateCardInput,
): CommandResult<{ cardId: CardId; tabId: TabId }> {
  const tab = newTabState(input.tab);
  const card = {
    id: createCardId(),
    rect: newCardRect(state, input),
    tabs: [tab],
    activeTabId: tab.id,
  };
  return { state: withNewCard(state, card), output: { cardId: card.id, tabId: tab.id } };
}

/** 把一张卡摆到 `rect`：挪位置、改大小都走它，只动这一张，叠在别的卡上也行。 */
export function moveCard(state: CanvasState, cardId: CardId, rect: WorldRect): CanvasState {
  const card = requireCard(state, cardId);
  return isSameRect(card.rect, rect) ? state : replaceCard(state, { ...card, rect });
}

/** 把一张卡排到最上面；它已经独自在最上面就不动。 */
export function raiseCard(state: CanvasState, cardId: CardId): CanvasState {
  const card = requireCard(state, cardId);
  const top = topZOf(state.cards);
  const isAloneOnTop = card.z === top && state.cards.every((each) => each === card || each.z < top);
  return isAloneOnTop ? state : replaceCard(state, { ...card, z: top + 1 });
}

/** 记下镜头。 */
export function setCamera(state: CanvasState, camera: Camera): CanvasState {
  return { ...state, camera };
}

/** 关掉一张卡，连同里面所有页签。 */
export function closeCard(state: CanvasState, cardId: CardId): CanvasState {
  requireCard(state, cardId);
  return withoutCard(state, cardId);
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
  input: {
    readonly sourceCardId: CardId;
    readonly targetCardId: CardId;
    /** 插到目标卡页签条的第几个；不给就排到最后。 */
    readonly index?: number | undefined;
  },
): CanvasState {
  const source = requireCard(state, input.sourceCardId);
  const target = requireCard(state, input.targetCardId);
  if (source.id === target.id) {
    throw new Error('不能把卡并进它自己');
  }
  const at = Math.min(input.index ?? target.tabs.length, target.tabs.length);
  const merged: CardState = {
    ...target,
    tabs: [...target.tabs.slice(0, at), ...source.tabs, ...target.tabs.slice(at)],
    activeTabId: source.activeTabId,
  };
  return withoutCard(replaceCard(state, merged), source.id);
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

/** {@link fillBlankTab} 的输入：换成什么内容、这种卡想要的大小（卡片类型的 `defaultSize`），以及一格多大。 */
export interface FillBlankTabInput {
  readonly tabId: TabId;
  readonly tab: NewContentTab;
  readonly size: GridSize;
  readonly cell: CellSize;
}

// 量出来的像素有小数，差不到一个像素就当没改过
const SAME_SIZE_TOLERANCE_PX = 1;

/**
 * 是不是刚新增出来、还没人动过大小的空白卡：只有一个页签，还是空白卡的大小（按此刻的格子换算）。
 * 卡里还有别的页签、用户调过大小的，都按现在的大小来，不替用户改。
 */
function isFreshBlankCard(card: CardState, cell: CellSize): boolean {
  const blank = cardPixelSize(BLANK_CARD_SIZE, cell);
  const isBlankSize =
    Math.abs(card.rect.w - blank.w) < SAME_SIZE_TOLERANCE_PX &&
    Math.abs(card.rect.h - blank.h) < SAME_SIZE_TOLERANCE_PX;
  return card.tabs.length === 1 && isBlankSize;
}

/**
 * 把一个空白页签换成内容页签：页签 id 和它在页签条里的位置都不变，并切成这张卡的当前页签。
 * 空白页签上没挂模型和内容状态，所以不用换 id。
 *
 * 卡还是刚新增出来的空白卡时（{@link isFreshBlankCard}），顺带长到 `size`（需求 0153）：左上角不动，往右、往下长，
 * 不挤别的卡。
 * @throws 画布上没有这个页签、它不是空白页签时
 */
export function fillBlankTab(state: CanvasState, input: FillBlankTabInput): CanvasState {
  const { card, index } = requireTab(state, input.tabId);
  if (card.tabs[index]?.kind !== 'blank') {
    throw new Error(`页签 ${input.tabId} 不是空白页签`);
  }
  const tabs = card.tabs.with(index, { id: input.tabId, ...input.tab });
  const rect = isFreshBlankCard(card, input.cell)
    ? { ...card.rect, ...cardPixelSize(input.size, input.cell) }
    : card.rect;
  return replaceCard(state, { ...card, tabs, activeTabId: input.tabId, rect });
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
export function closeTab(state: CanvasState, tabId: TabId): CanvasState {
  requireTab(state, tabId);
  return takeTabOut(state, tabId);
}

/** 这个页签所在的卡只留它，别的页签一起关掉，它成了当前页签（需求 0075，页签菜单的「关闭其他页签」）。 */
export function closeOtherTabs(state: CanvasState, tabId: TabId): CanvasState {
  const { card, index } = requireTab(state, tabId);
  const kept = card.tabs.slice(index, index + 1);
  return replaceCard(state, { ...card, tabs: kept, activeTabId: tabId });
}

/**
 * 给内容页签改别名（需求 0151）：去掉前后空白；`null`、空串是去掉别名、显示回原名。跟原名一样的由界面换成 `null`
 * 再交来：原名是组件按此刻的状态和语言给的，画布状态里没有。
 * @throws 画布上没有这个页签、它是空白页签、去掉空白后超过 {@link TAB_ALIAS_MAX_LENGTH} 个字时
 */
export function renameTab(
  state: CanvasState,
  input: { readonly tabId: TabId; readonly alias: string | null },
): CanvasState {
  const alias = input.alias?.trim() ?? '';
  if (alias.length > TAB_ALIAS_MAX_LENGTH) {
    throw new Error(`页签的名字最多 ${TAB_ALIAS_MAX_LENGTH} 个字`);
  }
  return updateContentTab(state, input.tabId, (tab) => {
    const { alias: _previous, ...rest } = tab;
    return alias === '' ? rest : { ...rest, alias };
  });
}

/** 切到某个页签。 */
export function activateTab(state: CanvasState, tabId: TabId): CanvasState {
  const { card } = requireTab(state, tabId);
  return replaceCard(state, { ...card, activeTabId: tabId });
}

/** 让这张卡看得见：别的卡临时放大着就还原放大；没有放大的、放大的就是它，原样返回。 */
export function uncoverCard(state: CanvasState, cardId: CardId): CanvasState {
  const isCoveredByOther = state.maximizedCardId !== null && state.maximizedCardId !== cardId;
  return isCoveredByOther ? { ...state, maximizedCardId: null } : state;
}

/** 切到某个页签，并让它所在的卡看得见（见 {@link uncoverCard}）。 */
export function focusTab(state: CanvasState, tabId: TabId): CanvasState {
  const { card } = requireTab(state, tabId);
  return uncoverCard(activateTab(state, tabId), card.id);
}

function insertTab(
  state: CanvasState,
  destination: { cardId: CardId; index?: number | undefined },
  tab: TabState,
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
 * 挪动页签：换到别的卡、在自己的卡里调顺序、拖出来变成一张新卡（排在最上面）。页签 id 不变，所以它的模型还是同一个实例。
 * @throws 目标卡不存在时
 */
export function moveTab(
  state: CanvasState,
  input: { readonly tabId: TabId; readonly to: TabDestination },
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
  const removed = takeTabOut(state, tabId);
  if (to.kind === 'card') {
    return insertTab(removed, to, tab);
  }
  return withNewCard(removed, {
    id: createCardId(),
    rect: to.rect,
    tabs: [tab],
    activeTabId: tab.id,
  });
}
