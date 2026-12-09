import { GRID_ROWS, MIN_CARD_SIZE, type CardId, type GridSize, type TabId } from '@openatelier/sdk';
import { createCardId, createTabId } from '../ids.ts';
import {
  clampBetween,
  isInsideCanvas,
  isSameGridRect,
  rectsOverlap,
  VISIBLE_COLS,
  type GridCell,
  type GridRect,
} from '../layout/grid.ts';
import { placeNewCard } from '../layout/placement.ts';
import type { PlacedCard, PushResult } from '../layout/push.ts';
import { closeGap, insertBeside, type InsertSide } from '../layout/insert-beside.ts';
import {
  BLANK_CARD_SIZE,
  cardsBesides,
  isOnGrid,
  rectsOfStatus,
  requireCard,
  requireTab,
  scrollViewOf,
  TAB_ALIAS_MAX_LENGTH,
  updateContentTab,
  type CanvasState,
  type CardPlacement,
  type CardState,
  type CardStatus,
  type FloatBox,
  type GridPlacement,
  type NewContentTab,
  type NewTab,
  type TabState,
} from './canvas-state.ts';
import { pushWithinLayer, type GridChange } from './grid-layer.ts';

// 画布模型每条命令的纯逻辑：输入旧状态，返回新状态；放不下、找不到时抛错，状态不动。

/** 改布局的命令都要告诉画布「视口此刻看到的是第几列」：模型里记的滚动位置落后一拍。 */
export interface ViewColumn {
  readonly viewCol: number;
}

/** 新建卡片的输入。 */
/** 插到缝里：插到哪张普通卡的哪一边。 */
export interface BesideTarget {
  readonly targetCardId: CardId;
  readonly side: InsertSide;
}

/** 新建一张卡：里面的页签、大小，放在哪（右键那一格、插到缝里，或者都不给就找空位）。 */
export interface CreateCardInput extends ViewColumn {
  readonly tab: NewTab;
  readonly size: GridSize;
  /** 右键点的那一格（画布坐标）；没有就在当前这一屏里找空位。 */
  readonly at?: GridCell | undefined;
  /** 插到一张普通卡的缝里，跟拖卡松手插缝一样让位（{@link insertBeside}）；给了就不看 `at`（需求 0025）。 */
  readonly beside?: BesideTarget | undefined;
}

/**
 * 页签挪到哪：别的卡（或自己这张卡的第 index 个）；拖出来变成一张新卡，放在 `rect`，
 * 或者插到一张卡的缝里（{@link insertBeside}），新卡的大小是 `size`。
 */
export type TabDestination =
  | { readonly kind: 'card'; readonly cardId: CardId; readonly index?: number | undefined }
  | { readonly kind: 'new-card'; readonly rect: GridRect }
  | ({ readonly kind: 'beside'; readonly size: GridSize } & BesideTarget);

/** 拖整张占网格的卡松手时去哪：空白处的一块、插到一张卡的缝里、并进一张卡。 */
export type CardDrop =
  | { readonly kind: 'rect'; readonly rect: GridRect }
  | ({ readonly kind: 'beside' } & BesideTarget)
  | { readonly kind: 'merge'; readonly targetCardId: CardId };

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

/**
 * 把一张占网格的卡挪到或缩放到 `change.rect`，同一层挡路的卡按挤占规则让开（{@link pushWithinLayer}）。
 * @throws 卡是悬浮的、`rect` 小于最小尺寸或越出画布上下边、挤不下时
 */
function placeOnGrid(state: CanvasState, card: CardState, change: GridChange): CanvasState {
  if (!isOnGrid(card)) {
    throw new Error(`卡片 ${card.id} 是悬浮的，位置按比例算，不走网格`);
  }
  const { rect } = change;
  const isPlaceable =
    rect.w >= MIN_CARD_SIZE.w && rect.h >= MIN_CARD_SIZE.h && isInsideCanvas(rect);
  if (!isPlaceable) {
    throw new Error(`这里放不下：${JSON.stringify(rect)}`);
  }
  const pushed = pushWithinLayer(state.cards, card, change);
  if (pushed === undefined) {
    throw new Error(
      card.status === 'pinned'
        ? '固定的卡放不下：会把别的固定卡挤出画布区'
        : '左边放不下：挡路的卡都缩到最小了',
    );
  }
  const rectById = new Map(pushed.map((placed) => [placed.id, placed.rect]));
  const cards = state.cards.map((each) => {
    const moved = rectById.get(each.id);
    return moved === undefined || !isOnGrid(each) ? each : { ...each, rect: moved };
  });
  return { ...state, cards };
}

/** 把算出来的位置写回去。 */
function withPlacements(state: CanvasState, placed: PushResult): CanvasState {
  const rectById = new Map(placed.map((each) => [each.id, each.rect]));
  const cards = state.cards.map((card) => {
    const rect = rectById.get(card.id);
    const isUnchanged = rect === undefined || !isOnGrid(card) || isSameGridRect(rect, card.rect);
    return isUnchanged ? card : { ...card, rect };
  });
  return { ...state, cards };
}

// 落点那一格就是新卡的左上角；高度超出画布底边时往上挪，不让它越界
function rectAtCell(at: GridCell, size: GridSize): GridRect {
  const h = Math.min(size.h, GRID_ROWS);
  return { col: at.col, row: Math.min(at.row, GRID_ROWS - h), w: size.w, h };
}

function newNormalCard(tab: TabState, rect: GridRect): CardState {
  return { id: createCardId(), status: 'normal', rect, tabs: [tab], activeTabId: tab.id };
}

/**
 * 插到目标卡下面时新卡的大小：下面剩几行就最多几行（需求 0025）。
 * @throws 下面剩的行不到卡片最小的高时
 */
function sizeBelow(target: GridRect, size: GridSize): GridSize {
  const roomBelow = GRID_ROWS - (target.row + target.h);
  if (roomBelow < MIN_CARD_SIZE.h) {
    throw new Error(`下面放不下新卡了：只剩 ${String(roomBelow)} 行`);
  }
  return { w: size.w, h: Math.min(size.h, roomBelow) };
}

/**
 * 新卡插到一张普通卡的缝里（{@link insertBeside}），压到的卡跟拖卡插缝一样让开。
 * @throws 目标不是普通卡、插不进去时
 */
function withNewCardBeside(
  state: CanvasState,
  request: { readonly card: CardState; readonly size: GridSize; readonly beside: BesideTarget },
): CanvasState {
  const { card, size, beside } = request;
  const target = requireCard(state, beside.targetCardId);
  if (target.status !== 'normal') {
    throw new Error(`新卡只能插到普通卡的缝里，卡片 ${target.id} 不是普通卡`);
  }
  const placed = insertBeside({
    others: cardsBesides(state.cards, card),
    dragged: { id: card.id, size: beside.side === 'bottom' ? sizeBelow(target.rect, size) : size },
    targetId: target.id,
    side: beside.side,
  });
  if (placed === undefined) {
    throw new Error(`新卡插不到卡片 ${target.id} 的 ${beside.side} 那一边：放不下`);
  }
  return withPlacements({ ...state, cards: [...state.cards, card] }, placed);
}

/** 新建一张卡，里面一个页签；压住别人时把别人挤开，或者插到一张卡的缝里。 */
export function createCard(
  state: CanvasState,
  input: CreateCardInput,
): CommandResult<{ cardId: CardId; tabId: TabId }> {
  const tab = newTabState(input.tab);
  const seen = { ...state, scrollCol: input.viewCol };
  if (input.beside !== undefined) {
    const card = newNormalCard(tab, { col: 0, row: 0, ...input.size });
    return {
      state: withNewCardBeside(seen, { card, size: input.size, beside: input.beside }),
      output: { cardId: card.id, tabId: tab.id },
    };
  }
  // 用户在哪点就在哪下卡，挡路的普通卡让开；没指定落点（菜单新建、跳转新开）才去找空位
  const rect =
    input.at === undefined
      ? placeNewCard({
          preferred: input.size,
          others: rectsOfStatus(state.cards, 'normal'),
          view: scrollViewOf(input.viewCol),
        })
      : rectAtCell(input.at, input.size);
  const card = newNormalCard(tab, rect);
  return {
    state: placeOnGrid({ ...seen, cards: [...seen.cards, card] }, card, { kind: 'move', rect }),
    output: { cardId: card.id, tabId: tab.id },
  };
}

/** 把一张占网格的卡挪到 `rect`，压住的卡向右让开。 */
export function moveCard(state: CanvasState, cardId: CardId, rect: GridRect): CanvasState {
  return placeOnGrid(state, requireCard(state, cardId), { kind: 'move', rect });
}

/**
 * 拿走一张普通卡以后，它那一排紧挨着的卡往左补上（{@link closeGap}）。固定卡、悬浮卡拿走不补。
 * @returns 补完的状态（拿走的卡还在原处）和补完以后同一层别的卡
 */
function liftedFrom(
  state: CanvasState,
  card: CardState,
): { readonly state: CanvasState; readonly others: ReturnType<typeof cardsBesides> } {
  const others = cardsBesides(state.cards, card);
  if (card.status !== 'normal' || !isOnGrid(card)) {
    return { state, others };
  }
  const closed = closeGap(others, card.rect);
  return { state: withPlacements(state, closed), others: closed };
}

/**
 * 拖整张占网格的卡松手（需求 0013）：普通卡先让它那一排紧挨着的卡往左补上空位，再放到 `to`：
 * 空白处的一块（压住的卡向右让开）、插到一张普通卡的缝里（{@link insertBeside}）、并进一张卡。
 * @throws 卡是悬浮的、插入的两张卡不都是普通卡或是同一张、放不下时
 */
export function dropCard(
  state: CanvasState,
  input: ViewColumn & { readonly cardId: CardId; readonly to: CardDrop },
): CanvasState {
  const card = requireCard(state, input.cardId);
  if (!isOnGrid(card)) {
    throw new Error(`卡片 ${card.id} 是悬浮的，拖它不走网格`);
  }
  const { to } = input;
  const lifted = liftedFrom(state, card);
  if (to.kind === 'merge') {
    return mergeCards(lifted.state, {
      sourceCardId: card.id,
      targetCardId: to.targetCardId,
      viewCol: input.viewCol,
    });
  }
  if (to.kind === 'rect') {
    return placeOnGrid(lifted.state, card, { kind: 'move', rect: to.rect });
  }
  if (card.status !== 'normal' || card.id === to.targetCardId) {
    throw new Error(
      `卡片 ${card.id} 不能插到卡片 ${to.targetCardId} 旁边：只有普通卡能插到别的普通卡的缝里`,
    );
  }
  const placed = insertBeside({
    others: lifted.others,
    dragged: { id: card.id, size: { w: card.rect.w, h: card.rect.h } },
    targetId: to.targetCardId,
    side: to.side,
  });
  if (placed === undefined) {
    throw new Error(
      `卡片 ${card.id} 插不到卡片 ${to.targetCardId} 的 ${to.side} 那一边：目标不是普通卡或者放不下`,
    );
  }
  return withPlacements(lifted.state, placed);
}

/**
 * 把一张占网格的卡缩放成 `rect`：左边界往左伸时挡路的卡向左顶（顶到墙就由近到远缩小），
 * 否则压住的卡向右让开。
 */
export function resizeCard(state: CanvasState, cardId: CardId, rect: GridRect): CanvasState {
  return placeOnGrid(state, requireCard(state, cardId), { kind: 'resize', rect });
}

/** 把一张悬浮的卡挪到 `box`（画布区里的比例）。 @throws 卡不是悬浮的时候 */
export function floatCard(state: CanvasState, cardId: CardId, box: FloatBox): CanvasState {
  const card = requireCard(state, cardId);
  if (card.status !== 'floating') {
    throw new Error(`卡片 ${cardId} 不是悬浮的，位置按网格算`);
  }
  return replaceCard(state, { ...card, box });
}

/** {@link setCardStatus} 的输入。 */
export interface SetCardStatusInput extends ViewColumn {
  readonly cardId: CardId;
  readonly status: CardStatus;
  /** 这张卡此刻在画布区里占的比例，换成悬浮时用它定位置。 */
  readonly box: FloatBox;
  /**
   * 这张卡此刻在画布区里吸附到的那几格（屏幕坐标），悬浮的卡回到网格时用它：
   * 格子和比例之间差着画布四周的边和卡片间距，只有界面知道像素，由界面量好。
   */
  readonly screenRect: GridRect;
}

/**
 * 换一张卡的状态，位置跟着换算：
 *
 * - 普通 → 固定：画布坐标减去当前看到的第一列，卡就钉在屏幕上此刻的位置。
 * - 固定 → 普通：加回来，卡回到画布上它此刻对应的位置。
 * - 换成悬浮：用界面量到的比例，脱离网格。
 * - 悬浮 → 网格：用界面量到的屏幕格子（普通卡再加上当前看到的第一列），压住别人就把别人挤开。
 */
export function setCardStatus(state: CanvasState, input: SetCardStatusInput): CanvasState {
  const card = requireCard(state, input.cardId);
  if (card.status === input.status) {
    return state;
  }
  const seen = { ...state, scrollCol: input.viewCol, maximizedCardId: null };
  if (input.status === 'floating') {
    return replaceCard(seen, withPlacement(card, { status: 'floating', box: input.box }));
  }
  const rect = isOnGrid(card)
    ? shiftedForStatus({
        rect: card.rect,
        from: card.status,
        to: input.status,
        viewCol: input.viewCol,
      })
    : rectFromScreen(input.screenRect, input.viewCol, input.status);
  const moved = withPlacement(card, { status: input.status, rect });
  return placeOnGrid(replaceCard(seen, moved), moved, { kind: 'move', rect });
}

// 整套换掉位置，不留上一个状态的坐标：换成悬浮的卡不该还带着 rect，回到网格的卡不该还带着 box
function withPlacement(card: CardState, placement: CardPlacement): CardState {
  return { id: card.id, tabs: card.tabs, activeTabId: card.activeTabId, ...placement };
}

/** 固定的卡按画布区（屏幕）算，普通卡按画布算；两者差的就是当前看到的第一列。 */
interface StatusShift {
  readonly rect: GridRect;
  readonly from: 'normal' | 'pinned';
  readonly to: 'normal' | 'pinned';
  readonly viewCol: number;
}

function shiftedForStatus({ rect, from, to, viewCol }: StatusShift): GridRect {
  if (from === to) {
    return rect;
  }
  const col = to === 'pinned' ? rect.col - viewCol : rect.col + viewCol;
  return { ...rect, col: Math.max(0, col) };
}

// 悬浮的卡回到网格：它在屏幕上盖住的那几格先夹回一屏里、不小于最小尺寸，普通卡再换成画布坐标
function rectFromScreen(
  screenRect: GridRect,
  viewCol: number,
  status: 'normal' | 'pinned',
): GridRect {
  const w = clampBetween(screenRect.w, MIN_CARD_SIZE.w, VISIBLE_COLS);
  const h = clampBetween(screenRect.h, MIN_CARD_SIZE.h, GRID_ROWS);
  const screenCol = clampBetween(screenRect.col, 0, VISIBLE_COLS - w);
  return {
    col: status === 'pinned' ? screenCol : screenCol + viewCol,
    row: clampBetween(screenRect.row, 0, GRID_ROWS - h),
    w,
    h,
  };
}

/** 关掉一张卡，连同里面所有页签。 */
export function closeCard(
  state: CanvasState,
  input: ViewColumn & { readonly cardId: CardId },
): CanvasState {
  requireCard(state, input.cardId);
  return { ...withoutCard(state, input.cardId), scrollCol: input.viewCol };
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
  const withMerged = replaceCard({ ...state, scrollCol: input.viewCol }, merged);
  return withoutCard(withMerged, source.id);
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

/** {@link fillBlankTab} 的输入：换成什么内容，以及这种卡想要的大小（卡片类型的 `defaultSize`）。 */
export interface FillBlankTabInput {
  readonly tabId: TabId;
  readonly tab: NewContentTab;
  readonly size: GridSize;
}

/**
 * 把一个空白页签换成内容页签：页签 id 和它在页签条里的位置都不变，并切成这张卡的当前页签。
 * 空白页签上没挂模型和内容状态，所以不用换 id。
 *
 * 卡还是刚新增出来的空白卡时（{@link isFreshBlankCard}），顺带按 `size` 摆大小（需求 0153）：
 * 新大小怎么落见 {@link grownRect}，挡路的同层卡照缩放的规矩向右让开；让不开就保持原来的大小。
 * @throws 画布上没有这个页签、它不是空白页签时
 */
export function fillBlankTab(state: CanvasState, input: FillBlankTabInput): CanvasState {
  const { card, index } = requireTab(state, input.tabId);
  if (card.tabs[index]?.kind !== 'blank') {
    throw new Error(`页签 ${input.tabId} 不是空白页签`);
  }
  const filled: CardState = {
    ...card,
    tabs: card.tabs.with(index, { id: input.tabId, ...input.tab }),
    activeTabId: input.tabId,
  };
  const withFilled = replaceCard(state, filled);
  if (!isFreshBlankCard(card)) {
    return withFilled;
  }
  const rect = grownRect(card, cardsBesides(state.cards, card), input.size);
  const placed = pushWithinLayer(withFilled.cards, card, { kind: 'resize', rect });
  return placed === undefined ? withFilled : withPlacements(withFilled, placed);
}

/**
 * 空白卡按 `size` 长大以后占哪一块：左上角不动，往右、往下长；越出画布底边时整张往上挪，
 * 但往上挪会压到同层别的卡（比如 ⇧⌘D 插在一张卡下面的空白卡）就不挪，高只长到画布底。
 * 为了长大不把原来在它上面的卡挤走：挤占只会把卡往右推，往上长压到的卡会被推离原位。
 */
function grownRect(
  card: CardState & GridPlacement,
  others: readonly PlacedCard[],
  size: GridSize,
): GridRect {
  const { col, row } = card.rect;
  const shifted = rectAtCell({ col, row }, size);
  const strideAbove: GridRect = { col, row: shifted.row, w: size.w, h: row - shifted.row };
  const isAboveTaken =
    strideAbove.h > 0 && others.some((other) => rectsOverlap(strideAbove, other.rect));
  if (!isAboveTaken) {
    return shifted;
  }
  return { col, row, w: size.w, h: Math.min(size.h, GRID_ROWS - row) };
}

/**
 * 是不是刚新增出来、还没人动过大小的空白卡：在网格上，只有一个页签，还是空白卡的大小。
 * 卡里还有别的页签、用户调过大小、新增时为了放下截短过的，都按现在的大小来，不替用户改。
 */
function isFreshBlankCard(card: CardState): card is CardState & GridPlacement {
  return (
    isOnGrid(card) &&
    card.tabs.length === 1 &&
    card.rect.w === BLANK_CARD_SIZE.w &&
    card.rect.h === BLANK_CARD_SIZE.h
  );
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
  return { ...takeTabOut(state, input.tabId), scrollCol: input.viewCol };
}

/** 这个页签所在的卡只留它，别的页签一起关掉，它成了当前页签（需求 0075，页签菜单的「关闭其他页签」）。 */
export function closeOtherTabs(
  state: CanvasState,
  input: ViewColumn & { readonly tabId: TabId },
): CanvasState {
  const { card, index } = requireTab(state, input.tabId);
  const kept = card.tabs.slice(index, index + 1);
  return {
    ...replaceCard(state, { ...card, tabs: kept, activeTabId: input.tabId }),
    scrollCol: input.viewCol,
  };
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

/** 页签拖出来变成一张新卡：原卡（页签已经拿走）、页签、去处。 */
interface TabAsNewCard {
  /** 拿走页签之前的原卡：拿走的是它最后一个页签时它已经从 `state` 里消失了。 */
  readonly source: CardState;
  readonly tab: CardState['tabs'][number];
  readonly to: Exclude<TabDestination, { kind: 'card' }>;
}

/**
 * 把页签变成一张新的普通卡：放在 `rect`（压住的向右让开），或者插到一张卡的缝里。
 * 拖走的是原卡最后一个页签、原卡又是普通卡时（原卡已经没了），它那一排紧挨着的卡先往左补上（{@link closeGap}）。
 * @throws 放不下、插入的目标不是普通卡时
 */
function withTabAsNewCard(state: CanvasState, request: TabAsNewCard): CanvasState {
  const { source, tab, to } = request;
  const rect = to.kind === 'beside' ? { col: 0, row: 0, ...to.size } : to.rect;
  const newCard: CardState = {
    id: createCardId(),
    status: 'normal',
    rect,
    tabs: [tab],
    activeTabId: tab.id,
  };
  const isSourceGone = source.tabs.length === 1 && isOnGrid(source) && source.status === 'normal';
  const others = cardsBesides(state.cards, newCard);
  const closed = isSourceGone ? closeGap(others, source.rect) : others;
  const closedState = withPlacements(state, closed);
  const withNewCard = { ...closedState, cards: [...closedState.cards, newCard] };
  if (to.kind === 'new-card') {
    return placeOnGrid(withNewCard, newCard, { kind: 'move', rect });
  }
  const placed = insertBeside({
    others: closed,
    dragged: { id: newCard.id, size: to.size },
    targetId: to.targetCardId,
    side: to.side,
  });
  if (placed === undefined) {
    throw new Error(
      `页签 ${tab.id} 插不到卡片 ${to.targetCardId} 旁边：目标不是普通卡、放不下，或者是页签拖走后就没了的原卡`,
    );
  }
  return withPlacements(withNewCard, placed);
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
  const seen = { ...state, scrollCol: input.viewCol };
  const removed = takeTabOut(seen, tabId);
  if (to.kind === 'card') {
    return insertTab(removed, to, tab);
  }
  return withTabAsNewCard(removed, { source: card, tab, to });
}
