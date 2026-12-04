import { isCardId, type CardState } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { boxOfCard, cardLayers, type CanvasViewport } from '../canvas/card-layers.ts';
import { isInsideCard } from './card-element.ts';

const HALF = 2;

/** 指针下面是哪张卡的标题栏。 */
export function cardHeaderAt(clientX: number, clientY: number): CardId | undefined {
  const cardId = document
    .elementFromPoint(clientX, clientY)
    ?.closest('[data-card-header]')
    ?.getAttribute('data-card-header');
  return isCardId(cardId) ? cardId : undefined;
}

/** 指针下面是哪张卡的页签条，以及该插在第几个页签前面（按页签中线算）。 */
export function tabStripAt(
  clientX: number,
  clientY: number,
): { cardId: CardId; index: number } | undefined {
  const strip = document.elementFromPoint(clientX, clientY)?.closest('[data-tab-strip]');
  const cardId = strip?.getAttribute('data-tab-strip');
  if (strip === null || strip === undefined || !isCardId(cardId)) {
    return undefined;
  }
  const tabs = [...strip.querySelectorAll('[data-tab-id]')];
  const index = tabs.findIndex((tab) => {
    const bounds = tab.getBoundingClientRect();
    return clientX < bounds.left + bounds.width / HALF;
  });
  return { cardId, index: index === -1 ? tabs.length : index };
}

/** 指针是不是落在滚动画布的空白处（不在任何卡片上）。 */
export function isOverEmptyCanvas(
  clientX: number,
  clientY: number,
  viewport: HTMLElement,
): boolean {
  const element = document.elementFromPoint(clientX, clientY);
  return element !== null && viewport.contains(element) && !isInsideCard(element);
}

/** 画布区在屏幕上的位置。 */
interface AreaOrigin {
  readonly left: number;
  readonly top: number;
}

/** {@link mergeTargetAt} 要知道的东西。 */
export interface MergeSearch {
  readonly pointer: { readonly x: number; readonly y: number };
  readonly cards: readonly CardState[];
  /** 格子多大、画布区多大、这一刻看到的是第几列。 */
  readonly viewport: CanvasViewport;
  readonly areaOrigin: AreaOrigin;
  /** 标题栏有多高（像素）。 */
  readonly headerHeight: number;
  /** 被拖的那张卡不算自己的标题栏。 */
  readonly exceptCardId: CardId;
}

function isPointerOnHeader(card: CardState, search: MergeSearch): boolean {
  const { areaSize } = search.viewport;
  const box = boxOfCard(card, search.viewport);
  const left = search.areaOrigin.left + box.left * areaSize.width;
  const top = search.areaOrigin.top + box.top * areaSize.height;
  const { x, y } = search.pointer;
  return (
    x >= left && x < left + box.width * areaSize.width && y >= top && y < top + search.headerHeight
  );
}

/**
 * 指针瞄着哪张卡的标题栏，用来判断这次拖动是不是要合并。
 *
 * 位置按**模型里的**位置算，不按眼前的 DOM：拖动中挤占预览会把卡挪开、还带着过渡动画，
 * 按 DOM 命中就永远瞄不上它的标题栏。合并一旦认定，挤占预览会整个收回去，
 * 卡滑回原位，眼前看到的也就回到了这里算的位置。
 *
 * 几张卡叠在一起时取最上面那张，顺序跟画面一致：悬浮 > 固定 > 普通。
 */
export function mergeTargetAt(search: MergeSearch): CardId | undefined {
  const { normal, pinned, floating } = cardLayers(search.cards);
  const fromBottomUp: readonly CardState[] = [...normal, ...pinned, ...floating];
  let target: CardId | undefined;
  for (const card of fromBottomUp) {
    if (card.id !== search.exceptCardId && isPointerOnHeader(card, search)) {
      target = card.id;
    }
  }
  return target;
}
