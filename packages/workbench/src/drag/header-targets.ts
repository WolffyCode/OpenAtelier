import type { CardState, WorldPoint, WorldRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import {
  areaOriginOf,
  worldAtClient,
  type CanvasEnvironment,
} from '../canvas/canvas-environment.ts';
import { cardElementIn } from './card-element.ts';

// 标题栏、页签由 CardFrame 和页签条标着（card/card-frame.tsx、card/tab-strip.tsx）
const HEADER_SELECTOR = '[data-card-header]';
const TAB_SELECTOR = '[data-tab-id], [data-sole-tab-id]';
const HALF = 2;
// 缩小以后标题栏这一条至少按屏幕 22 像素算，不然瞄不中（设计第 3.2 节）
const MIN_HEADER_SCREEN_PX = 22;

/** 一张卡的标题栏在世界里占哪一条，页签条上每个页签的中线（世界横坐标，从左到右）。 */
export interface HeaderTarget {
  readonly cardId: CardId;
  readonly z: number;
  readonly band: WorldRect;
  readonly tabMids: readonly number[];
}

function isInside(point: WorldPoint, rect: WorldRect): boolean {
  const isWithinX = point.x >= rect.x && point.x < rect.x + rect.w;
  return isWithinX && point.y >= rect.y && point.y < rect.y + rect.h;
}

/**
 * 开拖时把画着的卡的标题栏和页签量好（需求 0186：拖动中不读布局）。量的是屏幕位置，换成世界坐标存下来，
 * 拖动中滚轮平移了画布也照样对得上。没画出来的卡（在视口外很远）没有标题栏可瞄，不算。缩小了的卡（含摘要面，
 * 标题栏藏着但还占着那一条）按屏幕上至少 22 像素高瞄（需求 0189）。
 */
export function measureHeaderTargets(
  environment: CanvasEnvironment,
  cards: readonly CardState[],
): HeaderTarget[] {
  const root = environment.areaRef.current;
  const origin = areaOriginOf(environment);
  const minHeight = MIN_HEADER_SCREEN_PX / environment.camera.get().zoom;
  return cards.flatMap((card) => {
    const header = cardElementIn(root, card.id)?.querySelector<HTMLElement>(HEADER_SELECTOR);
    if (header === null || header === undefined) {
      return [];
    }
    // 缩略档整张卡在屏幕上可能还没 22 像素高：这一条不超出卡
    const height = Math.min(card.rect.h, Math.max(header.offsetHeight, minHeight));
    const band = { x: card.rect.x, y: card.rect.y, w: card.rect.w, h: height };
    const tabMids = [...header.querySelectorAll(TAB_SELECTOR)].map((tab) => {
      const box = tab.getBoundingClientRect();
      const mid = { x: box.left + box.width / HALF, y: box.top };
      return worldAtClient(environment, origin, mid).x;
    });
    return [{ cardId: card.id, z: card.z, band, tabMids }];
  });
}

/** 指针下最上面那张卡（`except` 那张不算）：叠着的卡看 `z`。 */
export function topCardAt(
  cards: readonly CardState[],
  point: WorldPoint,
  except?: CardId,
): CardState | undefined {
  return cards
    .filter((card) => card.id !== except && isInside(point, card.rect))
    .reduce<CardState | undefined>(
      (top, card) => (top === undefined || card.z > top.z ? card : top),
      undefined,
    );
}

/** 指针在不在这张卡的标题栏上。 */
export function headerOf(
  targets: readonly HeaderTarget[],
  card: CardState | undefined,
  point: WorldPoint,
): HeaderTarget | undefined {
  const target = targets.find((each) => each.cardId === card?.id);
  return target !== undefined && isInside(point, target.band) ? target : undefined;
}

/** 页签插到第几个：指针在哪个页签中线的左边就插在它前面，都不是就排到最后。 */
export function insertIndexAt(target: HeaderTarget, x: number): number {
  const index = target.tabMids.findIndex((mid) => x < mid);
  return index === -1 ? target.tabMids.length : index;
}
