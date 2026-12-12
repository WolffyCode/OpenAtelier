import { cardIdSchema, tabIdSchema } from '@openatelier/sdk';
import { hostIdSchema, type HostId } from '@openatelier/protocol';
import type { CardId, GridSize, JsonValue, TabId } from '@openatelier/sdk';
import { z } from 'zod';
import { ZOOM_MAX, ZOOM_MIN, type Camera, type WorldRect } from '../layout/world.ts';

/**
 * 一个页签对一种场景自己改过的跳转规则（需求 0003）：每次新增、新增后固定（同组的进同一张卡；组是整张画布一份，
 * 组里的可以在不同页签上，需求 0150）、选择已有（同一张画布上指定的卡）。`autoChanged` 标的是「选择已有」的卡不在了、
 * 打开时自动改成的。
 */
export type JumpRule =
  | { readonly target: 'new' }
  | { readonly target: 'bound'; readonly group: string; readonly autoChanged?: true | undefined }
  | { readonly target: 'existing'; readonly cardId: CardId };

/**
 * 空白页签：右键「新增卡片」、卡里「新增页签」加出来的，内容区是卡片类型的宫格，点一格它就原地变成内容页签。
 * 它是外壳自己的东西，不是组件：没有模型，也没有内容状态。
 */
export interface BlankTabState {
  readonly id: TabId;
  readonly kind: 'blank';
}

/** 空白卡片的大小：还没选卡片类型，就用跟新建卡片默认一样的 8 列 × 8 行；选了以后也不再变。 */
export const BLANK_CARD_SIZE: GridSize = { w: 8, h: 8 };

/** 内容页签：显示哪个组件、打开时的参数。页签的内容在它的模型里，不在画布状态里。 */
export interface ContentTabState {
  readonly id: TabId;
  readonly kind: 'content';
  readonly component: string;
  readonly params: JsonValue;
  /**
   * 这个页签对着哪台主机（需求 0255，多主机口子第 1 个）：从宫格建卡时记成组件所属插件登记在的那台，以后一直对着它；
   * 组件的视图经 `ViewProps.hostId` 拿到它，插件只请这台主机带起后台部分。可选、不涨画布格式号：没有它的页签照常读出来，
   * 要主机的组件自己画「关掉重开」。
   */
  readonly hostId?: HostId | undefined;
  /** 这个页签自己改过的跳转规则：场景 → 规则，只存跟出厂默认不一样的；没改过就没有这一项。 */
  readonly jump?: Readonly<Record<string, JumpRule>> | undefined;
  /**
   * 用户给这个页签起的名字（需求 0151）：只盖住这个页签在画布上显示的名字，组件给的标题不变；没改过名就没有这一项。
   * 去掉前后空白后不空，最多 {@link TAB_ALIAS_MAX_LENGTH} 个字。跟着页签走，关掉页签就没了。
   */
  readonly alias?: string | undefined;
}

/** 卡片里的一个页签。 */
export type TabState = BlankTabState | ContentTabState;

/** 画布上的一张卡。卡片不是单独的模型，它是画布状态的一部分。 */
export interface CardState {
  readonly id: CardId;
  /** 在世界里占哪一块（100% 缩放时的像素，需求 0186）。 */
  readonly rect: WorldRect;
  /** 叠放的先后：越大越在上面。点一下卡就把它排到最上面。 */
  readonly z: number;
  /** 至少一个。 */
  readonly tabs: readonly TabState[];
  readonly activeTabId: TabId;
}

/**
 * 关掉的一个页签（需求 0198）：原来在哪张卡的第几个；那张卡也不在了，就按 `cardRect` 在原处开一张。
 * 只记内容页签：空白页签没有东西可找回。
 */
interface ClosedTab {
  readonly kind: 'tab';
  readonly tab: ContentTabState;
  readonly cardId: CardId;
  readonly index: number;
  readonly cardRect: WorldRect;
}

/** 关掉的一整张卡（需求 0198）：位置、页签、当前页签都照关的时候。 */
interface ClosedCard {
  readonly kind: 'card';
  readonly card: CardState;
}

/** 最近关掉的一个页签或一张卡，⇧⌘T 照它开回来。 */
export type ClosedItem = ClosedTab | ClosedCard;

/** 最近关掉的最多记几个（需求 0198）。 */
export const RECENTLY_CLOSED_LIMIT = 20;

/** 画布模型的状态。 */
export interface CanvasState {
  /** 镜头：画布区看着世界的哪一块、缩放多少。只动「怎么看」。 */
  readonly camera: Camera;
  /** 数组的顺序不代表什么：叠放看 `z`，摆在哪看 `rect`。 */
  readonly cards: readonly CardState[];
  /**
   * 「新增后固定」各组固定住的卡：组 → 卡（需求 0150）。整张画布一份，组里的功能可以在不同页签、不同卡上；
   * 卡可能已经被关掉了，用之前要查它还在不在。
   */
  readonly groupCards: Readonly<Record<string, CardId>>;
  /** 正在临时放大的卡；不持久化。 */
  readonly maximizedCardId: CardId | null;
  /**
   * 这张画布上最近关掉的页签和卡，最后关的在最后，最多 {@link RECENTLY_CLOSED_LIMIT} 个（需求 0198）。
   * 不持久化：跟浏览器的「重新打开关掉的标签」一样只管这一次打开；合并、拖出不算关。它跟着画布模型，模型一重建就清空：
   * 删了这张画布；这张画布被重新读，包括别的页面写了这张画布、本页面接管编辑。
   */
  readonly recentlyClosed: readonly ClosedItem[];
}

// 坐标离谱地大的当坏数据：拖、缩放都到不了那么远，只可能是存坏了
const MAX_WORLD_COORD = 10_000_000;
const worldCoord = z.number().finite().min(-MAX_WORLD_COORD).max(MAX_WORLD_COORD);
const worldLength = z.number().finite().positive().max(MAX_WORLD_COORD);

/** 世界里一块矩形的 schema：坐标、宽高都是有限的数，宽高大于 0。 */
export const worldRectSchema = z.object({
  x: worldCoord,
  y: worldCoord,
  w: worldLength,
  h: worldLength,
});

/** 镜头的 schema：缩放在 10%～200% 之间。 */
export const cameraSchema = z.object({
  x: worldCoord,
  y: worldCoord,
  zoom: z.number().min(ZOOM_MIN).max(ZOOM_MAX),
});

/** 叠放先后的 schema。 */
export const cardZSchema = z.number().int().finite();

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

/** 「新增后固定」各组固定住的卡的 schema：组 → 卡。 */
export const groupCardsSchema = z.record(z.string().min(1), cardIdSchema);

/** 页签别名最多几个字（需求 0151）。 */
export const TAB_ALIAS_MAX_LENGTH = 60;

const HIGH_SURROGATE_MIN = 0xd800;
const HIGH_SURROGATE_MAX = 0xdbff;

// 上限按码元数算（跟 renameTab 的检查一致），截在一个 emoji 这类占两个码元的字中间时，去掉剩下的半个，不然末尾显示成「�」
function withoutHalfCharAtEnd(text: string): string {
  const lastCode = text.charCodeAt(text.length - 1);
  const isHalfPair = lastCode >= HIGH_SURROGATE_MIN && lastCode <= HIGH_SURROGATE_MAX;
  return isHalfPair ? text.slice(0, -1) : text;
}

/**
 * 把一段文字整理成能存的页签别名：去掉前后空白，超过 {@link TAB_ALIAS_MAX_LENGTH} 个字的截到上限；整理完是空的返回
 * `null`（没有别名）。
 */
export function tidyTabAlias(text: string): string | null {
  const alias = withoutHalfCharAtEnd(text.trim().slice(0, TAB_ALIAS_MAX_LENGTH)).trimEnd();
  return alias === '' ? null : alias;
}

// 读回来的别名宽容地收：别名只是显示用的名字，不合规则的整理一下，整理完是空的、根本不是文字的当没有，不连累页签的
// 组件、参数和跳转规则（比如以后放宽了上限、用户又退回旧版本）。写的时候 renameTab 照样严格查
const storedTabAliasSchema = z
  .unknown()
  .transform((value) =>
    typeof value === 'string' ? (tidyTabAlias(value) ?? undefined) : undefined,
  );

const blankTabSchema = z.object({ kind: z.literal('blank') });

/** 内容页签的 schema（不含 id）：组件 id 和打开时的参数。 */
export const contentTabSchema = z.object({
  kind: z.literal('content'),
  component: z.string().min(1),
  params: z.json(),
  hostId: hostIdSchema.optional(),
});

/** 新页签的 schema（不含 id）：空白页签，或者组件 id 加打开时的参数。 */
export const newTabSchema = z.discriminatedUnion('kind', [blankTabSchema, contentTabSchema]);

/** 新页签（不含 id）。 */
export type NewTab = z.output<typeof newTabSchema>;

/** 内容页签（不含 id）。 */
export type NewContentTab = z.output<typeof contentTabSchema>;

/**
 * 页签的 schema：空白页签，或者内容页签。存储读回来的页签也按它校验（需求 0004）。
 * 跳转规则只在内容页签上：空白页签不是组件，不会打开东西。
 */
export const tabStateSchema = z.discriminatedUnion('kind', [
  blankTabSchema.extend({ id: tabIdSchema }),
  contentTabSchema.extend({
    id: tabIdSchema,
    jump: jumpRulesSchema.optional(),
    alias: storedTabAliasSchema.optional(),
  }),
]);

/** 一张卡的 schema：位置、叠放先后、页签、当前页签。存储读回来的卡也按它校验。 */
export const cardStateSchema = z.object({
  id: cardIdSchema,
  rect: worldRectSchema,
  z: cardZSchema,
  tabs: z.array(tabStateSchema).min(1),
  activeTabId: tabIdSchema,
});

/** 画布模型打开时的参数：初始布局。 */
export const canvasParamsSchema = z.object({
  camera: cameraSchema,
  cards: z.array(cardStateSchema),
  groupCards: groupCardsSchema,
});

/** 画布模型打开时的参数。 */
export type CanvasParams = z.output<typeof canvasParamsSchema>;

/** 最上面那张卡的叠放先后；一张卡都没有时是 0。 */
export function topZOf(cards: readonly CardState[]): number {
  return cards.reduce((top, card) => Math.max(top, card.z), 0);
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

/** 找内容页签。 @throws 画布上没有这个页签、它是空白页签时 */
export function requireContentTab(state: CanvasState, tabId: TabId): ContentTabState {
  const { card, index } = requireTab(state, tabId);
  const tab = card.tabs[index];
  if (tab?.kind !== 'content') {
    throw new Error(`页签 ${tabId} 不是内容页签`);
  }
  return tab;
}

/** 改画布上的一个内容页签，别的都不动。 @throws 画布上没有这个页签、它是空白页签时 */
export function updateContentTab(
  state: CanvasState,
  tabId: TabId,
  change: (tab: ContentTabState) => ContentTabState,
): CanvasState {
  const { card } = requireTab(state, tabId);
  const changed = change(requireContentTab(state, tabId));
  const tabs = card.tabs.map((tab) => (tab.id === tabId ? changed : tab));
  const cards = state.cards.map((each) => (each.id === card.id ? { ...card, tabs } : each));
  return { ...state, cards };
}
