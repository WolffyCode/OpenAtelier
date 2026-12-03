import { MIN_CARD_SIZE, type CardId, type JsonValue, type TabId } from '@openatelier/sdk';
import { z } from 'zod';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { rightEdgeOf, VISIBLE_COLS, type GridRect, type ScrollView } from '../layout/grid.ts';

/** 卡片里的一个页签：显示哪个组件、打开时的参数。页签的内容在它的模型里，不在画布状态里。 */
export interface TabState {
  readonly id: TabId;
  readonly component: string;
  readonly params: JsonValue;
}

/** 画布上的一张卡：位置和大小、是否固定、页签。卡片不是单独的模型，它是画布状态的一部分。 */
export interface CardState {
  readonly id: CardId;
  /** 固定的卡按固定区算，其余按滚动画布算。 */
  readonly rect: GridRect;
  readonly isPinned: boolean;
  /** 至少一个。 */
  readonly tabs: readonly TabState[];
  readonly activeTabId: TabId;
}

/** 画布模型的状态。 */
export interface CanvasState {
  /** 滚动画布看到的第一列。 */
  readonly scrollCol: number;
  readonly cards: readonly CardState[];
  /** 正在临时放大的卡；不持久化。 */
  readonly maximizedCardId: CardId | null;
}

const MIN_INDEX = 0;

/** 网格矩形的 schema：不小于卡片的最小尺寸。 */
export const gridRectSchema = z.object({
  col: z.number().int().min(MIN_INDEX),
  row: z.number().int().min(MIN_INDEX),
  w: z.number().int().min(MIN_CARD_SIZE.w),
  h: z.number().int().min(MIN_CARD_SIZE.h),
});

/** 新页签的 schema：组件 id 和打开时的参数。 */
export const newTabSchema = z.object({ component: z.string().min(1), params: z.json() });

/** 新页签：组件 id 和打开时的参数。 */
export type NewTab = z.output<typeof newTabSchema>;

const tabStateSchema = newTabSchema.extend({ id: tabIdSchema });

const cardStateSchema = z.object({
  id: cardIdSchema,
  rect: gridRectSchema,
  isPinned: z.boolean(),
  tabs: z.array(tabStateSchema).min(1),
  activeTabId: tabIdSchema,
});

/** 画布模型打开时的参数：初始布局。 */
export const canvasParamsSchema = z.object({
  scrollCol: z.number().int().min(MIN_INDEX),
  cards: z.array(cardStateSchema),
});

/** 画布模型打开时的参数。 */
export type CanvasParams = z.output<typeof canvasParamsSchema>;

/** 固定区占几列：由固定的卡算出来，不单独存。 */
export function zoneColumnCount(cards: readonly CardState[]): number {
  return rightEdgeOf(cards.filter((card) => card.isPinned).map((card) => card.rect));
}

/** 从第 `firstCol` 列看过去的那一屏滚动画布。 */
export function scrollViewOf(cards: readonly CardState[], firstCol: number): ScrollView {
  return { firstCol, colCount: VISIBLE_COLS - zoneColumnCount(cards) };
}

/** 跟这张卡在同一个区（固定区或滚动画布）里的其他卡的位置。 */
export function rectsBesides(cards: readonly CardState[], card: CardState): GridRect[] {
  return cards
    .filter((other) => other.id !== card.id && other.isPinned === card.isPinned)
    .map((other) => other.rect);
}

/** 滚动画布里所有卡的位置。 */
export function scrollRectsOf(cards: readonly CardState[]): GridRect[] {
  return cards.filter((card) => !card.isPinned).map((card) => card.rect);
}

/** 找卡片。 @throws 没有这张卡时 */
export function requireCard(state: CanvasState, cardId: CardId): CardState {
  const card = state.cards.find((candidate) => candidate.id === cardId);
  if (card === undefined) {
    throw new Error(`画布上没有卡片 ${cardId}`);
  }
  return card;
}

/** 页签在哪张卡的第几个。 */
export interface TabLocation {
  readonly card: CardState;
  readonly index: number;
}

/** 找页签在哪张卡里。 @throws 画布上没有这个页签时 */
export function requireTab(state: CanvasState, tabId: TabId): TabLocation {
  for (const card of state.cards) {
    const index = card.tabs.findIndex((tab) => tab.id === tabId);
    if (index >= 0) {
      return { card, index };
    }
  }
  throw new Error(`画布上没有页签 ${tabId}`);
}
