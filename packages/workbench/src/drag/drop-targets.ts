import {
  dropZoneAt,
  isOnGrid,
  type CardState,
  type CardStatus,
  type DropZone,
  type ZoneTarget,
} from '@openatelier/client-core';
import type { CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { CARD_GAP, cellBoxOf, pixelsOfBox, rectToPixels } from '../canvas/grid-geometry.ts';
import { cardElementIn } from './card-element.ts';

const HALF = 2;
/** 宽卡的合并区最多这么多列，再往里就是插入区。 */
const MERGE_REACH_COLS = 8;
/** 合并区和插入区的分界要越过多少像素才换：停在分界上不会一会儿合并一会儿插入。 */
const SPLIT_HYSTERESIS_PX = 8;
/** 进出一张卡的边要越过多少像素才算。 */
const EDGE_HYSTERESIS_PX = 4;
const HEADER_SELECTOR = '[data-card-header]';
const TAB_SELECTOR = '[data-tab-id]';

/** 标题栏底边离卡片框上边多远：所有卡的标题栏一样高，量画布上任意一张就行。 */
function headerOffsetIn(area: HTMLElement): number {
  const card = cardElementIn(area);
  const header = card?.querySelector(HEADER_SELECTOR);
  if (card === null || header === null || header === undefined) {
    return 0;
  }
  return header.getBoundingClientRect().bottom - card.getBoundingClientRect().top;
}

// 占网格的卡给整格的框（含四周半个缝），标题栏区要算上上面那半个缝；悬浮的卡就是它自己的框
function zoneTargetOf(
  card: CardState,
  environment: CanvasEnvironment,
  headerOffset: number,
): ZoneTarget {
  if (!isOnGrid(card)) {
    return {
      id: card.id,
      layer: card.status,
      box: pixelsOfBox(card.box, environment.areaSize),
      headerHeight: headerOffset,
    };
  }
  return {
    id: card.id,
    layer: card.status,
    box: cellBoxOf(card.rect, environment.metrics),
    headerHeight: CARD_GAP / HALF + headerOffset,
  };
}

/** {@link startZoneTracking} 的输入。 */
export interface ZoneTracking {
  /** 被拖的东西在哪一层；拖页签按普通层算。 */
  readonly layer: CardStatus;
  /** 拖起来那一刻画布上的卡，不含被拖走的那张。 */
  readonly cards: readonly CardState[];
}

/**
 * 一次拖动里按指针判区（规则见 client-core 的 `dropZoneAt`）：拖起来时把卡换算成像素框记下，
 * 之后每次只传指针，区不跟着挤占预览跑；上一次的区留着做迟滞。
 */
export function startZoneTracking(
  environment: CanvasEnvironment,
  tracking: ZoneTracking,
): (clientX: number, clientY: number) => DropZone {
  const area = environment.areaRef.current;
  const headerOffset = area === null ? 0 : headerOffsetIn(area);
  const targets = tracking.cards.map((card) => zoneTargetOf(card, environment, headerOffset));
  let previous: DropZone | undefined;
  let from: { x: number; y: number } | undefined;
  return (clientX, clientY) => {
    const bounds = area?.getBoundingClientRect();
    const pointer = { x: clientX - (bounds?.left ?? 0), y: clientY - (bounds?.top ?? 0) };
    const zone = dropZoneAt(
      {
        pointer,
        from,
        areaSize: environment.areaSize,
        scrollLeft: environment.viewportRef.current?.scrollLeft ?? 0,
        layer: tracking.layer,
        targets,
        mergeReach: MERGE_REACH_COLS * environment.metrics.colPx,
        splitHysteresis: SPLIT_HYSTERESIS_PX,
        edgeHysteresis: EDGE_HYSTERESIS_PX,
      },
      previous,
    );
    previous = zone;
    from = pointer;
    return zone;
  };
}

/** 一张卡（按模型里的位置）的左边在屏幕上的横坐标。 */
function cardLeftOnScreen(card: CardState, environment: CanvasEnvironment): number {
  const areaLeft = environment.areaRef.current?.getBoundingClientRect().left ?? 0;
  if (!isOnGrid(card)) {
    return areaLeft + pixelsOfBox(card.box, environment.areaSize).left;
  }
  const left = rectToPixels(card.rect, environment.metrics).left;
  const scrollLeft =
    card.status === 'normal' ? (environment.viewportRef.current?.scrollLeft ?? 0) : 0;
  return areaLeft + left - scrollLeft;
}

/**
 * 页签拖到一张卡的标题栏上时插在第几个页签前面：按页签中线算。
 * 页签的位置量的是它在卡里的偏移，卡正带着过渡滑回原位时也不会算错；指针按卡在模型里的位置换算。
 */
export function tabInsertIndex(
  card: CardState,
  clientX: number,
  environment: CanvasEnvironment,
): number {
  const element = cardElementIn(environment.areaRef.current, card.id);
  const tabs = [...(element?.querySelectorAll(TAB_SELECTOR) ?? [])];
  if (element === null || tabs.length === 0) {
    return card.tabs.length;
  }
  const elementLeft = element.getBoundingClientRect().left;
  const xInCard = clientX - cardLeftOnScreen(card, environment);
  const index = tabs.findIndex((tab) => {
    const bounds = tab.getBoundingClientRect();
    return xInCard < bounds.left - elementLeft + bounds.width / HALF;
  });
  return index === -1 ? tabs.length : index;
}
