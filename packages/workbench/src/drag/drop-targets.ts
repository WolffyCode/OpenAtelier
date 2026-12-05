import {
  canInsertBelow,
  cardsBesides,
  closeGap,
  dropZoneAt,
  isOnGrid,
  type CardState,
  type CardStatus,
  type DropZone,
  type GridRect,
  type SeamReach,
  type ZoneTarget,
} from '@openatelier/client-core';
import type { GridSize } from '@openatelier/sdk';
import type { CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { CARD_GAP, cellBoxOf, pixelsOfBox, rectToPixels } from '../canvas/grid-geometry.ts';
import { cardElementIn } from './card-element.ts';

const HALF = 2;
/**
 * 缝的感应范围（需求 0013）：左右竖缝往卡里是框宽的 22%，24～56 像素；上下横缝只认缝本身，往卡里 10 像素；
 * 框外 16 像素以内还算这张卡；换区越过 4 像素才算。照维护者试过的效果稿 `拖拽锚点效果.html`
 */
const SEAM_REACH: SeamReach = {
  sideRatio: 0.22,
  sideMin: 24,
  sideMax: 56,
  lineDepth: 10,
  outside: 16,
  hysteresis: 4,
};
const HEADER_SELECTOR = '[data-card-header]';
const TAB_SELECTOR = '[data-tab-id]';

/**
 * 拿走一张卡以后画布上的卡（需求 0013）：不含它；它是占网格的普通卡时，它那一排紧挨着的普通卡往左补上空位
 * （`closeGap`）。插到哪、松手的命令按这个样子算（拖动中眼前的样子见 `DragLayout`）；拖页签时，
 * 拖的是原卡最后一个页签才算拿走了原卡。
 */
export function liftedCards(cards: readonly CardState[], card: CardState): CardState[] {
  const others = cards.filter((each) => each.id !== card.id);
  if (card.status !== 'normal' || !isOnGrid(card)) {
    return others;
  }
  const closed = closeGap(cardsBesides(cards, card), card.rect);
  const rectById = new Map(closed.map((placed) => [placed.id, placed.rect]));
  return others.map((each) => {
    const rect = rectById.get(each.id);
    return rect === undefined || !isOnGrid(each) ? each : { ...each, rect };
  });
}

/** 标题栏底边离卡片框上边多远：所有卡的标题栏一样高，量画布上任意一张就行。 */
function headerOffsetIn(area: HTMLElement): number {
  const card = cardElementIn(area);
  const header = card?.querySelector(HEADER_SELECTOR);
  if (card === null || header === null || header === undefined) {
    return 0;
  }
  return header.getBoundingClientRect().bottom - card.getBoundingClientRect().top;
}

// 占网格的卡给整格的框（含四周半个缝），标题栏区要算上上面那半个缝；悬浮的卡就是它自己的框。
// 下边那道缝只在下面放得下被拖的东西时才有
function zoneTargetOf(
  card: CardState,
  environment: CanvasEnvironment,
  measure: { readonly headerOffset: number; readonly draggedSize: GridSize },
): ZoneTarget {
  if (!isOnGrid(card)) {
    return {
      id: card.id,
      layer: card.status,
      box: pixelsOfBox(card.box, environment.areaSize),
      headerHeight: measure.headerOffset,
      hasBottomSeam: false,
    };
  }
  return {
    id: card.id,
    layer: card.status,
    box: cellBoxOf(card.rect, environment.metrics),
    headerHeight: CARD_GAP / HALF + measure.headerOffset,
    hasBottomSeam: canInsertBelow(card.rect, measure.draggedSize),
  };
}

/** {@link startZoneTracking} 的输入。 */
export interface ZoneTracking {
  /** 被拖的东西在哪一层；拖页签按普通层算。 */
  readonly layer: CardStatus;
  /** 被拖的东西插进去以后多大：决定各张卡有没有下边那道缝。 */
  readonly draggedSize: GridSize;
}

/** 判区时眼前的样子：被拖的东西以外的卡此刻画在哪，和已经让出来的空位。 */
export interface ZoneView {
  readonly cards: readonly CardState[];
  readonly hold?: { readonly rect: GridRect; readonly zone: DropZone } | undefined;
}

/**
 * 一次拖动里按指针判区（规则见 client-core 的 `dropZoneAt`）：每次按眼前的卡算（需求 0014），
 * 区跟眼睛看到的一致；上一次的区留着做迟滞。
 */
export function startZoneTracking(
  environment: CanvasEnvironment,
  tracking: ZoneTracking,
): (clientX: number, clientY: number, view: ZoneView) => DropZone {
  const area = environment.areaRef.current;
  const measure = {
    headerOffset: area === null ? 0 : headerOffsetIn(area),
    draggedSize: tracking.draggedSize,
  };
  let previous: DropZone | undefined;
  return (clientX, clientY, view) => {
    const bounds = area?.getBoundingClientRect();
    const pointer = { x: clientX - (bounds?.left ?? 0), y: clientY - (bounds?.top ?? 0) };
    const { hold } = view;
    const zone = dropZoneAt(
      {
        pointer,
        areaSize: environment.areaSize,
        scrollLeft: environment.viewportRef.current?.scrollLeft ?? 0,
        layer: tracking.layer,
        targets: view.cards.map((card) => zoneTargetOf(card, environment, measure)),
        hold:
          hold === undefined
            ? undefined
            : {
                box: cellBoxOf(hold.rect, environment.metrics),
                layer: 'normal',
                zone: hold.zone,
              },
        reach: SEAM_REACH,
      },
      previous,
    );
    previous = zone;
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
