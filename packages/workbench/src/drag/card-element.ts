import type { WorldRect } from '@openatelier/client-core';

// 卡片元素上标 id 的属性由 CardFrame 写（card/card-frame.tsx），要找卡片的元素、
// 判断某个点是不是落在卡上，都从这里走，别各处再写一遍选择器。
const CARD_ID_ATTRIBUTE = 'data-card-id';
const CARD_SELECTOR = `[${CARD_ID_ATTRIBUTE}]`;

/** 从卡里的某个元素往上找到这张卡的元素。 */
export function closestCardElement(from: Element): HTMLElement | null {
  return from.closest<HTMLElement>(CARD_SELECTOR);
}

/** 某个容器里某张卡的元素；不给 `cardId` 时随便哪张都行（比如量所有卡都一样高的标题栏）。 */
export function cardElementIn(root: ParentNode | null, cardId?: string): HTMLElement | null {
  const selector = cardId === undefined ? CARD_SELECTOR : `[${CARD_ID_ATTRIBUTE}="${cardId}"]`;
  return root?.querySelector<HTMLElement>(selector) ?? null;
}

/** 这个事件目标落在哪张卡上；卡外的空白、画布背景是 `null`。 */
export function cardIdAt(target: EventTarget | null): string | null {
  return target instanceof Element
    ? (target.closest(CARD_SELECTOR)?.getAttribute(CARD_ID_ATTRIBUTE) ?? null)
    : null;
}

/** 这个事件目标是不是落在某张卡上（卡外的空白、画布背景都算不是）。 */
export function isInsideCard(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CARD_SELECTOR) !== null;
}

/**
 * 把一张卡的元素摆在世界里的 `rect`（需求 0186）：拖动、改大小时直接改 DOM，不等 React 重画，手感才跟得上指针。
 * 跟卡片框画的写法一样（card/card-frame.tsx 的 frameStyleOf），松手后 React 画出来的位置跟眼前的一样，不会闪一下。
 */
export function placeCardElement(element: HTMLElement, rect: WorldRect): void {
  element.style.transform = `translate(${String(rect.x)}px, ${String(rect.y)}px)`;
  element.style.width = `${String(rect.w)}px`;
  element.style.height = `${String(rect.h)}px`;
}
