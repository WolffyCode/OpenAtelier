import { MIN_CARD_SIZE, type CardId, type JsonValue, type TabId } from '@openatelier/sdk';
import { z } from 'zod';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import { VISIBLE_COLS, type GridRect, type ScrollView } from '../layout/grid.ts';
import type { PlacedCard } from '../layout/push.ts';

/**
 * 一个页签对一种场景自己改过的跳转规则（需求 0003）：每次新增、新增后固定（同组的进同一张卡）、
 * 选择已有（同一张画布上指定的卡）。`autoChanged` 标的是「选择已有」的卡不在了、打开时自动改成的。
 */
export type JumpRule =
  | { readonly target: 'new' }
  | { readonly target: 'bound'; readonly group: string; readonly autoChanged?: true | undefined }
  | { readonly target: 'existing'; readonly cardId: CardId };

/** 卡片里的一个页签：显示哪个组件、打开时的参数。页签的内容在它的模型里，不在画布状态里。 */
export interface TabState {
  readonly id: TabId;
  readonly component: string;
  readonly params: JsonValue;
  /** 这个页签自己改过的跳转规则：场景 → 规则，只存跟出厂默认不一样的；没改过就没有这一项。 */
  readonly jump?: Readonly<Record<string, JumpRule>> | undefined;
  /** 「新增后固定」固定住的目标卡：组 → 卡；还没固定过就没有这一项。 */
  readonly bound?: Readonly<Record<string, CardId>> | undefined;
}

/**
 * 卡片的三种状态，决定它的位置怎么算、跟谁互相挤、盖在谁上面：
 *
 * - `normal`：占网格里的位置，跟着画布横向滚动，参与挤占。
 * - `pinned`：钉在屏幕上此刻的位置，滚动画布时一动不动，普通卡从它下面划过去。
 * - `floating`：脱离网格，拖到哪停在哪，始终浮在最上面，不参与挤占。
 */
export type CardStatus = 'normal' | 'pinned' | 'floating';

/** 画布区里的一块，四个数都是占画布区宽高的比例（0～1）。悬浮的卡用它，不吸附格子。 */
export interface FloatBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 普通卡和固定卡的位置：网格坐标。普通卡按画布算，固定卡按画布区（屏幕）算。 */
export interface GridPlacement {
  readonly status: 'normal' | 'pinned';
  readonly rect: GridRect;
}

/** 悬浮卡的位置：画布区里的比例，窗口变大变小时跟着缩放。 */
interface FloatPlacement {
  readonly status: 'floating';
  readonly box: FloatBox;
}

/** 一张卡摆在哪：按状态分两套坐标。 */
export type CardPlacement = GridPlacement | FloatPlacement;

/** 画布上的一张卡。卡片不是单独的模型，它是画布状态的一部分。 */
export type CardState = CardPlacement & {
  readonly id: CardId;
  /** 至少一个。 */
  readonly tabs: readonly TabState[];
  readonly activeTabId: TabId;
};

/** 画布模型的状态。 */
export interface CanvasState {
  /** 滚动画布看到的第一列。 */
  readonly scrollCol: number;
  readonly cards: readonly CardState[];
  /** 正在临时放大的卡；不持久化。 */
  readonly maximizedCardId: CardId | null;
}

const MIN_INDEX = 0;
const MAX_RATIO = 1;

/** 网格矩形的 schema：不小于卡片的最小尺寸。 */
export const gridRectSchema = z.object({
  col: z.number().int().min(MIN_INDEX),
  row: z.number().int().min(MIN_INDEX),
  w: z.number().int().min(MIN_CARD_SIZE.w),
  h: z.number().int().min(MIN_CARD_SIZE.h),
});

const ratio = z.number().min(MIN_INDEX).max(MAX_RATIO);

/** 悬浮卡位置的 schema：画布区里的比例。 */
export const floatBoxSchema = z.object({
  left: ratio,
  top: ratio,
  width: z.number().positive().max(MAX_RATIO),
  height: z.number().positive().max(MAX_RATIO),
});

/** 一张卡摆在哪的 schema。 */
const cardPlacementSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('normal'), rect: gridRectSchema }),
  z.object({ status: z.literal('pinned'), rect: gridRectSchema }),
  z.object({ status: z.literal('floating'), box: floatBoxSchema }),
]);

/** 跳转规则的 schema。 */
export const jumpRuleSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('new') }),
  z.object({
    target: z.literal('bound'),
    group: z.string().min(1),
    autoChanged: z.literal(true).optional(),
  }),
  z.object({ target: z.literal('existing'), cardId: cardIdSchema }),
]);

/** 一个页签自己改过的那套跳转规则的 schema：场景 → 规则。 */
export const jumpRulesSchema = z.record(z.string().min(1), jumpRuleSchema);

/** 「新增后固定」固定住的目标卡的 schema：组 → 卡。 */
export const boundCardsSchema = z.record(z.string().min(1), cardIdSchema);

/** 新页签的 schema：组件 id 和打开时的参数。 */
export const newTabSchema = z.object({ component: z.string().min(1), params: z.json() });

/** 新页签：组件 id 和打开时的参数。 */
export type NewTab = z.output<typeof newTabSchema>;

const tabStateSchema = newTabSchema.extend({
  id: tabIdSchema,
  jump: jumpRulesSchema.optional(),
  bound: boundCardsSchema.optional(),
});

const cardBodySchema = z.object({
  id: cardIdSchema,
  tabs: z.array(tabStateSchema).min(1),
  activeTabId: tabIdSchema,
});

const cardStateSchema = z.intersection(cardBodySchema, cardPlacementSchema);

/** 画布模型打开时的参数：初始布局。 */
export const canvasParamsSchema = z.object({
  scrollCol: z.number().int().min(MIN_INDEX),
  cards: z.array(cardStateSchema),
});

/** 画布模型打开时的参数。 */
export type CanvasParams = z.output<typeof canvasParamsSchema>;

/** 从第 `firstCol` 列看过去的那一屏：看得到的列数就是一整屏，固定的卡不占普通卡的列。 */
export function scrollViewOf(firstCol: number): ScrollView {
  return { firstCol, colCount: VISIBLE_COLS };
}

/** 是不是占网格的卡（普通或固定）。悬浮的卡按比例摆，不在网格上。 */
export function isOnGrid(card: CardState): card is CardState & GridPlacement {
  return card.status !== 'floating';
}

/**
 * 跟这张卡同一层的其他卡：挤占和碰撞只在同一层里算（普通跟普通、固定跟固定），
 * 悬浮的卡不在网格上，它自己也没有同层的卡。
 */
export function cardsBesides(
  cards: readonly CardState[],
  card: Pick<CardState, 'id' | 'status'>,
): PlacedCard[] {
  return cards.flatMap((other) =>
    other.id !== card.id && other.status === card.status && isOnGrid(other)
      ? [{ id: other.id, rect: other.rect }]
      : [],
  );
}

/** 某一状态的卡占的位置，按列从左到右排好。 */
export function rectsOfStatus(
  cards: readonly CardState[],
  status: 'normal' | 'pinned',
): GridRect[] {
  return cards.flatMap((card) => (card.status === status ? [card.rect] : []));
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

/** 找页签本身。 @throws 画布上没有这个页签时 */
export function requireTabState(state: CanvasState, tabId: TabId): TabState {
  const { card, index } = requireTab(state, tabId);
  const tab = card.tabs[index];
  if (tab === undefined) {
    throw new Error(`画布上没有页签 ${tabId}`);
  }
  return tab;
}

/** 改画布上的一个页签，别的都不动。 @throws 画布上没有这个页签时 */
export function updateTab(
  state: CanvasState,
  tabId: TabId,
  change: (tab: TabState) => TabState,
): CanvasState {
  const { card } = requireTab(state, tabId);
  const tabs = card.tabs.map((tab) => (tab.id === tabId ? change(tab) : tab));
  const cards = state.cards.map((each) => (each.id === card.id ? { ...card, tabs } : each));
  return { ...state, cards };
}
