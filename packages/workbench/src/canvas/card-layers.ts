import { isOnGrid, type CardState, type FloatBox, type GridRect } from '@openatelier/client-core';
import {
  boxOfPixels,
  pixelsOfBox,
  rectNearPixels,
  rectToPixels,
  type AreaSize,
  type GridMetrics,
} from './grid-geometry.ts';

/** 占网格的两种状态：普通和固定。悬浮的卡不占格子。 */
export type GridStatus = 'normal' | 'pinned';

/** 占网格的卡：普通卡的 `rect` 按画布算，固定卡的按画布区（屏幕）算。 */
export type GridCard = CardState & { readonly status: GridStatus; readonly rect: GridRect };

/** 悬浮的卡：位置是画布区里的比例。 */
export type FloatCard = CardState & { readonly box: FloatBox };

/** 画布区这一刻看到的样子：格子多大、画布区多大、滚动到第几列。 */
export interface CanvasViewport {
  readonly metrics: GridMetrics;
  readonly areaSize: AreaSize;
  readonly viewCol: number;
}

/**
 * 三层卡片，从下到上：普通卡跟着横向滚动，固定卡钉在画布区上，悬浮卡浮在最上面。
 * 每层画在自己的容器里，层级写死在容器上，不给单张卡算 z-index。
 */
export interface CardLayers {
  readonly normal: readonly GridCard[];
  readonly pinned: readonly GridCard[];
  readonly floating: readonly FloatCard[];
}

/** 把画布上的卡按状态分到三层，各层内部保持卡片原来的顺序。 */
export function cardLayers(cards: readonly CardState[]): CardLayers {
  const normal: GridCard[] = [];
  const pinned: GridCard[] = [];
  const floating: FloatCard[] = [];
  for (const card of cards) {
    if (!isOnGrid(card)) {
      floating.push(card);
    } else if (card.status === 'pinned') {
      pinned.push(card);
    } else {
      normal.push(card);
    }
  }
  return { normal, pinned, floating };
}

/**
 * 一张卡此刻在画布区里占的比例：换成悬浮时按它定位，换成普通或固定时模型用它算回格子。
 * 普通卡要减掉滚动位置，固定卡的 `rect` 本来就是屏幕坐标。
 */
export function boxOfCard(card: CardState, viewport: CanvasViewport): FloatBox {
  if (!isOnGrid(card)) {
    return card.box;
  }
  const onScreen =
    card.status === 'pinned' ? card.rect : { ...card.rect, col: card.rect.col - viewport.viewCol };
  return boxOfPixels(rectToPixels(onScreen, viewport.metrics), viewport.areaSize);
}

/**
 * 一张卡此刻在画布区里盖住的格子（屏幕坐标）：悬浮的卡回到网格时模型按它定位置。
 * 悬浮卡按像素吸附到最近的格子，扣掉了画布四周的边和卡片间距，不是拿比例乘列数。
 */
export function screenRectOfCard(card: CardState, viewport: CanvasViewport): GridRect {
  if (!isOnGrid(card)) {
    return rectNearPixels(pixelsOfBox(card.box, viewport.areaSize), viewport.metrics);
  }
  return card.status === 'pinned'
    ? card.rect
    : { ...card.rect, col: card.rect.col - viewport.viewCol };
}
