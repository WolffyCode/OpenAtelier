import { useEffect, type RefObject } from 'react';
import { isPointerDragging } from '../drag/pointer-drag.ts';

/**
 * 设置里横着排的那一排卡上，这一下滚轮归谁（需求 0082）：
 * - `content`：没按 Shift、不在拖动，指针下有往这个方向滚得动的东西（卡片内容、放不下的页签条），浏览器照常滚它；
 * - `stop`：没按 Shift、不在拖动，指针下没有滚得动的东西（滚到头了、空白处、标题栏）。拦下，这片区域不动；
 * - `area`：按着 Shift，或者正拖着卡、页签、缩放把手：这片区域横着走，指针下的内容不动。
 */
export type WheelOwner = 'content' | 'stop' | 'area';

type Axis = 'x' | 'y';

function isScroller(element: Element, axis: Axis): boolean {
  const style = getComputedStyle(element);
  const overflow = axis === 'x' ? style.overflowX : style.overflowY;
  if (overflow !== 'auto' && overflow !== 'scroll') {
    return false;
  }
  if (axis === 'x') {
    return element.scrollWidth > element.clientWidth + 1;
  }
  return element.scrollHeight > element.clientHeight + 1;
}

function canScrollFurther(element: Element, axis: Axis, delta: number): boolean {
  const isX = axis === 'x';
  const position = isX ? element.scrollLeft : element.scrollTop;
  const room = isX
    ? element.scrollWidth - element.clientWidth
    : element.scrollHeight - element.clientHeight;
  if (delta > 0) {
    return position < room - 1;
  }
  return delta < 0 && position > 0;
}

/** 这一下主要是往哪个方向滚、滚多少：横的比竖的多就是横着（触控板横扫、Mac 上按着 Shift 的鼠标滚轮）。 */
export function dominantDelta(event: WheelEvent): { readonly axis: Axis; readonly delta: number } {
  return Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ? { axis: 'x', delta: event.deltaX }
    : { axis: 'y', delta: event.deltaY };
}

// 从指针下的元素往上，到这片区域自己滚动的那一层为止（不含）：它自己就是要被挪的那片，不算「指针下的内容」
function canContentScroll(event: WheelEvent, scroller: HTMLElement): boolean {
  const { axis, delta } = dominantDelta(event);
  let element = event.target instanceof Element ? event.target : null;
  while (element !== null && element !== scroller) {
    if (isScroller(element, axis) && canScrollFurther(element, axis, delta)) {
      return true;
    }
    element = element.parentElement;
  }
  return false;
}

/** `scroller` 是横着排、要被挪的那一排卡自己滚动的那一层。 */
function wheelOwner(event: WheelEvent, scroller: HTMLElement): WheelOwner {
  if (event.shiftKey || isPointerDragging()) {
    return 'area';
  }
  return canContentScroll(event, scroller) ? 'content' : 'stop';
}

/**
 * 设置里那一排卡上的鼠标滚轮（需求 0082）：默认只滚指针下的卡片内容，滚到头就停，这一排不动；按住 Shift、或者正拖着东西时，
 * 这一排横着走。画布不走这一套：画布的滚轮看选中的卡（canvas/canvas-wheel.ts）。
 */
export function useDeckWheel(deckRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const deck = deckRef.current;
    if (deck === null) {
      return undefined;
    }
    const handleWheel = (event: WheelEvent): void => {
      // 卡里的东西（比如页签条）已经把这一下滚轮用掉了
      if (event.defaultPrevented) {
        return;
      }
      const owner = wheelOwner(event, deck);
      if (owner === 'content') {
        return;
      }
      // 拦下：不然浏览器会自己横着滚（触控板横扫），或者把滚到头的这一下传出去
      event.preventDefault();
      if (owner === 'area') {
        deck.scrollLeft += dominantDelta(event).delta;
      }
    };
    // 要能 preventDefault，不能用被动监听
    deck.addEventListener('wheel', handleWheel, { passive: false });
    return () => deck.removeEventListener('wheel', handleWheel);
  }, [deckRef]);
}
