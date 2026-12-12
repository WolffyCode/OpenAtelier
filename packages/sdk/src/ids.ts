import { z } from 'zod';

declare const idBrand: unique symbol;

/** 带品牌的字符串 id：同是字符串，画布、卡片、页签的 id 不能互相传错。 */
export type BrandedId<Brand extends string> = string & { readonly [idBrand]: Brand };

/** 画布的 id，以 `canvas_` 开头，在整个客户端里唯一。 */
export type CanvasId = BrandedId<'CanvasId'>;

/** 卡片的 id，以 `card_` 开头，在整个客户端里唯一。 */
export type CardId = BrandedId<'CardId'>;

/** 页签的 id，以 `tab_` 开头，在整个客户端里唯一；页签换卡、换位置都不变。 */
export type TabId = BrandedId<'TabId'>;

const RANDOM_RADIX = 36;
const RANDOM_PART_LENGTH = 10;
const RANDOM_START = 2;
const CANVAS_PREFIX = 'canvas_';
const CARD_PREFIX = 'card_';
const TAB_PREFIX = 'tab_';
const GROUP_PREFIX = 'group_';

// 只要求在一个客户端里不重复：时间戳加随机数就够，不需要密码学强度，核心代码也拿不到 crypto
function uniqueSuffix(): string {
  const timePart = Date.now().toString(RANDOM_RADIX);
  const randomPart = Math.random()
    .toString(RANDOM_RADIX)
    .slice(RANDOM_START, RANDOM_START + RANDOM_PART_LENGTH);
  return `${timePart}${randomPart}`;
}

/** 是不是画布 id（`canvas_` 开头的字符串）。 */
export function isCanvasId(value: unknown): value is CanvasId {
  return typeof value === 'string' && value.startsWith(CANVAS_PREFIX);
}

/** 是不是卡片 id（`card_` 开头的字符串）。 */
export function isCardId(value: unknown): value is CardId {
  return typeof value === 'string' && value.startsWith(CARD_PREFIX);
}

/** 是不是页签 id（`tab_` 开头的字符串）。 */
export function isTabId(value: unknown): value is TabId {
  return typeof value === 'string' && value.startsWith(TAB_PREFIX);
}

function brandedId<Id extends string>(raw: string, isValid: (value: unknown) => value is Id): Id {
  if (!isValid(raw)) {
    throw new Error(`生成的 id 不合格式：${raw}`);
  }
  return raw;
}

/** 生成一个新的画布 id（`canvas_` 开头）。 */
export function createCanvasId(): CanvasId {
  return brandedId(`${CANVAS_PREFIX}${uniqueSuffix()}`, isCanvasId);
}

/** 生成一个新的卡片 id（`card_` 开头）。 */
export function createCardId(): CardId {
  return brandedId(`${CARD_PREFIX}${uniqueSuffix()}`, isCardId);
}

/** 生成一个新的页签 id（`tab_` 开头）。 */
export function createTabId(): TabId {
  return brandedId(`${TAB_PREFIX}${uniqueSuffix()}`, isTabId);
}

/**
 * 生成一个新的跳转组 id（`group_` 开头）：用户在联动设置里拆出来、或者打开时自动改出来的组用它。
 * 不含 `/`，所以跟「没写组的场景用场景 id 当组 id」撞不上。
 */
export function createGroupId(): string {
  return `${GROUP_PREFIX}${uniqueSuffix()}`;
}

/** 画布 id 的 schema。 */
export const canvasIdSchema = z.custom<CanvasId>(isCanvasId, '画布 id 要以 canvas_ 开头');

/** 卡片 id 的 schema。 */
export const cardIdSchema = z.custom<CardId>(isCardId, '卡片 id 要以 card_ 开头');

/** 页签 id 的 schema。 */
export const tabIdSchema = z.custom<TabId>(isTabId, '页签 id 要以 tab_ 开头');
