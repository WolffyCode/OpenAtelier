import { isInsideCardBody } from '../drag/card-element.ts';

/**
 * 横着排的一片区域（画布、设置里那一排卡）上，这一下滚轮归谁（需求 0073）：
 * - `content`：指针下有滚得动的东西，浏览器照常滚它；
 * - `stop`：不该动任何东西——滚得动的东西滚到头了，或者指针在卡片内容上竖着滚。拦下，免得浏览器把这一下传给外面那片区域；
 * - `canvas`：竖着的滚轮（或者按住 Shift 滚）在卡片内容以外，变成这片区域横滚；
 * - `browser`：触控板横着扫，交给浏览器横着滚这片区域。
 */
export type WheelOwner = 'content' | 'stop' | 'canvas' | 'browser';

type Axis = 'x' | 'y';

interface WheelIntent {
  readonly axis: Axis;
  readonly delta: number;
  /** 触控板横着扫：横的比竖的多。 */
  readonly isSwipe: boolean;
}

function intentOf(event: WheelEvent): WheelIntent {
  const isSwipe = Math.abs(event.deltaX) > Math.abs(event.deltaY);
  if (isSwipe) {
    return { axis: 'x', delta: event.deltaX, isSwipe };
  }
  // 按住 Shift 竖着滚是想横着滚
  return { axis: event.shiftKey ? 'x' : 'y', delta: event.deltaY, isSwipe };
}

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

function canScrollFurther(element: Element, intent: WheelIntent): boolean {
  const isX = intent.axis === 'x';
  const position = isX ? element.scrollLeft : element.scrollTop;
  const room = isX
    ? element.scrollWidth - element.clientWidth
    : element.scrollHeight - element.clientHeight;
  if (intent.delta > 0) {
    return position < room - 1;
  }
  return intent.delta < 0 && position > 0;
}

/** 从指针下的元素往上到这片区域（不含）之间，在这个方向上放不下、能滚的那些元素。 */
function scrollersUnder(target: EventTarget | null, area: HTMLElement, axis: Axis): Element[] {
  const scrollers: Element[] = [];
  let element = target instanceof Element ? target : null;
  while (element !== null && element !== area) {
    if (isScroller(element, axis)) {
      scrollers.push(element);
    }
    element = element.parentElement;
  }
  return scrollers;
}

/** `area` 是横着排的那片区域本身（画布的视口、设置里那一排卡）。 */
export function wheelOwner(event: WheelEvent, area: HTMLElement): WheelOwner {
  const intent = intentOf(event);
  const scrollers = scrollersUnder(event.target, area, intent.axis);
  if (scrollers.some((element) => canScrollFurther(element, intent))) {
    return 'content';
  }
  if (scrollers.length > 0) {
    return 'stop';
  }
  if (intent.axis === 'y' && isInsideCardBody(event.target)) {
    return 'stop';
  }
  return intent.isSwipe ? 'browser' : 'canvas';
}
