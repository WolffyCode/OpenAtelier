import { isCardId } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';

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
  return (
    element !== null && viewport.contains(element) && element.closest('[data-card-id]') === null
  );
}
