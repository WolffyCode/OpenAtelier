import { GRID_ROWS, type CanvasId, type CardId, type GridSize, type TabId } from '@openatelier/sdk';
import { createCardId, isCardId } from '../ids.ts';
import { isFree, VISIBLE_COLS, type GridRect } from '../layout/grid.ts';
import { placeNewCard } from '../layout/placement.ts';
import {
  BLANK_CARD_SIZE,
  cardPlacementSchema,
  groupCardsSchema,
  rectsOfStatus,
  scrollViewOf,
  tabStateSchema,
  type CardPlacement,
  type CardState,
  type TabState,
} from '../models/canvas-state.ts';
import { canvasEnvelopeSchema } from './records.ts';

/** 一张画布的布局：画布模型打开时的参数。 */
export interface CanvasLayout {
  readonly scrollCol: number;
  readonly cards: readonly CardState[];
  /** 「新增后固定」各组固定住的卡（需求 0150）。 */
  readonly groupCards: Readonly<Record<string, CardId>>;
}

/** 一张卡都没有的布局：新建的画布、读不出来换成的空白画布。 */
export const EMPTY_CANVAS_LAYOUT: CanvasLayout = { scrollCol: 0, cards: [], groupCards: {} };

/** 读出来、修好的一张画布。 */
export interface ParsedCanvas {
  readonly id: CanvasId;
  readonly name: string;
  readonly icon: string;
  readonly layout: CanvasLayout;
  /** 修了哪些地方；空的就是原样通过了校验。 */
  readonly problems: readonly string[];
}

// 位置读不出来的卡就按空白卡片的大小找个空位放
const SALVAGED_CARD_SIZE: GridSize = BLANK_CARD_SIZE;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface SalvagedCard {
  readonly card: CardState | undefined;
  readonly problems: readonly string[];
}

function salvageTabs(raw: Readonly<Record<string, unknown>>): {
  tabs: TabState[];
  droppedCount: number;
} {
  const rawTabs = Array.isArray(raw.tabs) ? raw.tabs : [];
  const tabs = rawTabs.flatMap((rawTab: unknown) => {
    const parsed = tabStateSchema.safeParse(rawTab);
    return parsed.success ? [parsed.data] : [];
  });
  return { tabs, droppedCount: rawTabs.length - tabs.length };
}

/**
 * 一张卡能救多少救多少：认不出来的页签去掉；没有页签的卡去掉（它本来就没有内容）；
 * 当前页签不在页签列表里改成第一个；位置读不出来的先记成「待放」，由 {@link fixOverlaps} 找空位。
 */
function salvageCard(raw: unknown, index: number): SalvagedCard {
  if (!isRecord(raw)) {
    return { card: undefined, problems: [`第 ${index} 张卡读不出来，去掉了`] };
  }
  const { tabs, droppedCount } = salvageTabs(raw);
  const problems: string[] = [];
  if (droppedCount > 0) {
    problems.push(`第 ${index} 张卡有 ${droppedCount} 个页签认不出来，去掉了`);
  }
  const [firstTab] = tabs;
  if (firstTab === undefined) {
    return { card: undefined, problems: [...problems, `第 ${index} 张卡没有页签，去掉了`] };
  }
  const id = isCardId(raw.id) ? raw.id : createCardId();
  if (id !== raw.id) {
    problems.push(`第 ${index} 张卡的 id 认不出来，换成了 ${id}`);
  }
  const activeTab = tabs.find((tab) => tab.id === raw.activeTabId);
  if (activeTab === undefined) {
    problems.push(`卡片 ${id} 的当前页签不在页签列表里，改成了第一个`);
  }
  const placement = cardPlacementSchema.safeParse(raw);
  const card: CardState = {
    id,
    ...(placement.success ? placement.data : unplacedCard()),
    tabs,
    activeTabId: (activeTab ?? firstTab).id,
  };
  return { card, problems };
}

// 先放在画布外面（第 -1 列），交给 fixOverlaps 当越界的卡换个空位
function unplacedCard(): CardPlacement {
  return { status: 'normal', rect: { col: -1, row: 0, ...SALVAGED_CARD_SIZE } };
}

function isInsideLayer(rect: GridRect, status: 'normal' | 'pinned'): boolean {
  const isWithinRows = rect.row >= 0 && rect.row + rect.h <= GRID_ROWS;
  const isWithinCols = rect.col >= 0 && (status === 'normal' || rect.col + rect.w <= VISIBLE_COLS);
  return isWithinRows && isWithinCols;
}

/**
 * 越界或者跟别的卡重叠（固定区和滚动画布分开算）的卡换个空位：重叠时保留数组里靠前的那张，
 * 有问题的那张按新建卡片的规则在滚动画布里找空位放（固定的放不下就变回普通卡），内容不动。
 */
function fixOverlaps(
  cards: readonly CardState[],
  scrollCol: number,
): { cards: CardState[]; problems: string[] } {
  const placed: CardState[] = [];
  const problems: string[] = [];
  for (const card of cards) {
    if (card.status === 'floating') {
      placed.push(card);
      continue;
    }
    const sameLayer = rectsOfStatus(placed, card.status);
    const isPlaceable = isInsideLayer(card.rect, card.status) && isFree(card.rect, sameLayer);
    if (isPlaceable) {
      placed.push(card);
      continue;
    }
    const rect = placeNewCard({
      preferred: { w: card.rect.w, h: Math.min(card.rect.h, GRID_ROWS) },
      others: rectsOfStatus(placed, 'normal'),
      view: scrollViewOf(scrollCol),
    });
    problems.push(`卡片 ${card.id} 越界或者跟别的卡重叠，换到了空位`);
    placed.push({ ...card, status: 'normal', rect });
  }
  return { cards: placed, problems };
}

/** 同一张画布里卡片 id 重复的，后出现的换新 id。 */
function dedupeCardIds(cards: readonly CardState[]): { cards: CardState[]; problems: string[] } {
  const seen = new Set<string>();
  const problems: string[] = [];
  const deduped = cards.map((card) => {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      return card;
    }
    const id = createCardId();
    problems.push(`卡片 id ${card.id} 重复了，后一张换成了 ${id}`);
    seen.add(id);
    return { ...card, id };
  });
  return { cards: deduped, problems };
}

// 组固定住的卡：读不出来就当都没固定过（下次打开时再新开），指向画布上没有的卡的去掉；以前的存储没有这一项
function salvageGroupCards(
  raw: unknown,
  cards: readonly CardState[],
): { groupCards: Record<string, CardId>; problems: string[] } {
  if (raw === undefined) {
    return { groupCards: {}, problems: [] };
  }
  const parsed = groupCardsSchema.safeParse(raw);
  if (!parsed.success) {
    return { groupCards: {}, problems: ['「新增后固定」固定住的卡读不出来，都当作还没固定过'] };
  }
  const presentIds = new Set(cards.map((card) => card.id));
  const groupCards = Object.fromEntries(
    Object.entries(parsed.data).filter(([, cardId]) => presentIds.has(cardId)),
  );
  return { groupCards, problems: [] };
}

/**
 * 读一条画布记录：外面那层（id、名字、图标、滚动位置）读不出来就整条当作读不出来，返回 `undefined`；
 * 卡片逐张救，修过的地方记在 `problems` 里。
 */
export function parseCanvasRecord(raw: unknown): ParsedCanvas | undefined {
  const envelope = canvasEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    return undefined;
  }
  const { id, name, icon, scrollCol } = envelope.data;
  const salvaged = envelope.data.cards.map((rawCard, index) => salvageCard(rawCard, index));
  const cards = salvaged.flatMap((each) => (each.card === undefined ? [] : [each.card]));
  const deduped = dedupeCardIds(cards);
  const fixed = fixOverlaps(deduped.cards, scrollCol);
  const groups = salvageGroupCards(envelope.data.groupCards, fixed.cards);
  return {
    id,
    name,
    icon,
    layout: { scrollCol, cards: fixed.cards, groupCards: groups.groupCards },
    problems: [
      ...salvaged.flatMap((each) => each.problems),
      ...deduped.problems,
      ...fixed.problems,
      ...groups.problems,
    ],
  };
}

/** 画布上所有页签的 id，按卡片和页签的顺序。 */
export function tabIdsOf(layout: CanvasLayout): TabId[] {
  return layout.cards.flatMap((card) => card.tabs.map((tab) => tab.id));
}

/** 读不出来的画布还能认出的名字和图标；认不出来就用 `fallback`。 */
export function salvageCanvasLabel(
  raw: unknown,
  fallback: { readonly name: string; readonly icon: string },
): { name: string; icon: string } {
  if (!isRecord(raw)) {
    return { ...fallback };
  }
  const name = typeof raw.name === 'string' && raw.name !== '' ? raw.name : fallback.name;
  const icon = typeof raw.icon === 'string' && raw.icon !== '' ? raw.icon : fallback.icon;
  return { name, icon };
}
