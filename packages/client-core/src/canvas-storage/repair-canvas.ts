import { createCardId, isCardId } from '@openatelier/sdk';
import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import { placeInView } from '../layout/placement.ts';
import {
  cardPixelSize,
  cellSizeOf,
  DEFAULT_AREA,
  HOME_CAMERA,
  viewportOf,
  type Camera,
  type WorldRect,
} from '../layout/world.ts';
import {
  BLANK_CARD_SIZE,
  cardZSchema,
  groupCardsSchema,
  tabStateSchema,
  worldRectSchema,
  type CardState,
  type TabState,
} from '../models/canvas-state.ts';
import { canvasEnvelopeSchema } from './canvas-records.ts';

/** 一张画布的布局：画布模型打开时的参数。 */
export interface CanvasLayout {
  readonly camera: Camera;
  readonly cards: readonly CardState[];
  /** 「新增后固定」各组固定住的卡（需求 0150）。 */
  readonly groupCards: Readonly<Record<string, CardId>>;
}

/** 一张卡都没有的布局：新建的画布、读不出来换成的空白画布。 */
export const EMPTY_CANVAS_LAYOUT: CanvasLayout = { camera: HOME_CAMERA, cards: [], groupCards: {} };

/** 读出来、修好的一张画布。 */
export interface ParsedCanvas {
  readonly id: CanvasId;
  readonly name: string;
  readonly icon: string;
  readonly layout: CanvasLayout;
  /** 修了哪些地方；空的就是原样通过了校验。 */
  readonly problems: readonly string[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 救下来的一张卡；位置或叠放先后读不出来的先空着，由 {@link placeLostCards} 补上。 */
type SalvagedState = Omit<CardState, 'rect' | 'z'> & {
  readonly rect: WorldRect | undefined;
  readonly z: number | undefined;
};

interface SalvagedCard {
  readonly card: SalvagedState | undefined;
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
 * 当前页签不在页签列表里改成第一个；位置、叠放先后读不出来的先空着，由 {@link placeLostCards} 补上。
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
  const rect = worldRectSchema.safeParse(raw.rect);
  const z = cardZSchema.safeParse(raw.z);
  const card: SalvagedState = {
    id,
    rect: rect.success ? rect.data : undefined,
    z: z.success ? z.data : undefined,
    tabs,
    activeTabId: (activeTab ?? firstTab).id,
  };
  return { card, problems };
}

/**
 * 位置读不出来（不是数、宽高不大于 0、坐标离谱地大）的卡按空白卡片的大小，在打开时眼前那一屏里找空位放；
 * 换了位置的、叠放先后读不出来的依次排到最上面。重叠是合法的（无限画布上卡可以叠），不算坏数据。
 */
function placeLostCards(
  cards: readonly SalvagedState[],
  camera: Camera,
): { cards: CardState[]; problems: string[] } {
  const placed: CardState[] = [];
  const problems: string[] = [];
  const size = cardPixelSize(BLANK_CARD_SIZE, cellSizeOf(DEFAULT_AREA));
  const viewport = viewportOf(camera, DEFAULT_AREA);
  // 先求出读得出来的层序里最大的，换了位置、层序读不出来的卡依次排在它上面，不跟读得出来的撞
  let top = Math.max(0, ...cards.flatMap((card) => (card.z === undefined ? [] : [card.z])));
  for (const card of cards) {
    let { rect, z } = card;
    if (rect === undefined) {
      const others = [
        ...cards.flatMap((each) => each.rect ?? []),
        ...placed.map((each) => each.rect),
      ];
      rect = placeInView({ size, others, viewport });
      problems.push(`卡片 ${card.id} 的位置读不出来，换到了空位`);
    } else if (z === undefined) {
      problems.push(`卡片 ${card.id} 的叠放先后读不出来，排到了最上面`);
    }
    if (z === undefined || rect !== card.rect) {
      top += 1;
      z = top;
    }
    placed.push({ ...card, rect, z });
  }
  return { cards: placed, problems };
}

/** 同一张画布里卡片 id 重复的，后出现的换新 id。 */
function dedupeCardIds<Card extends { readonly id: CardId }>(
  cards: readonly Card[],
): { cards: Card[]; problems: string[] } {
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

// 组固定住的卡：读不出来就当都没固定过（下次打开时再新开），指向画布上没有的卡的去掉
function salvageGroupCards(
  raw: unknown,
  cards: readonly CardState[],
): { groupCards: Record<string, CardId>; problems: string[] } {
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
 * 读一条画布记录：外面那层（id、名字、图标、镜头）读不出来就整条当作读不出来，返回 `undefined`；
 * 卡片逐张救，修过的地方记在 `problems` 里。
 */
export function parseCanvasRecord(raw: unknown): ParsedCanvas | undefined {
  const envelope = canvasEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    return undefined;
  }
  const { id, name, icon, camera } = envelope.data;
  const salvaged = envelope.data.cards.map((rawCard, index) => salvageCard(rawCard, index));
  const cards = salvaged.flatMap((each) => (each.card === undefined ? [] : [each.card]));
  const deduped = dedupeCardIds(cards);
  const fixed = placeLostCards(deduped.cards, camera);
  const groups = salvageGroupCards(envelope.data.groupCards, fixed.cards);
  return {
    id,
    name,
    icon,
    layout: { camera, cards: fixed.cards, groupCards: groups.groupCards },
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
