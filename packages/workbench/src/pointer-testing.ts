// 只给 workbench 自己的测试用：派发合成的指针事件，模拟按下、拖动、松手

/** 视口坐标里的一个点。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

type PointerEventType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

// Chromium 里鼠标的指针 id 是 1：用它派发的合成事件，setPointerCapture 也不会报错
const MOUSE_POINTER_ID = 1;
const PRIMARY_BUTTON = 0;
const HALF = 2;
// 拖动要先越过 4 像素的阈值才算开始
const PAST_THRESHOLD_PX = 6;

/** 派发一个会冒泡的合成指针事件；`point.isModifierHeld` 时带着 ⌘（测试里的工作台都按 Mac 算），`isControlHeld` 时带着 ⌃。 */
export function firePointer(
  type: PointerEventType,
  target: EventTarget,
  point: Point & { readonly isModifierHeld?: boolean; readonly isControlHeld?: boolean },
): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: MOUSE_POINTER_ID,
      isPrimary: true,
      button: PRIMARY_BUTTON,
      clientX: point.x,
      clientY: point.y,
      metaKey: point.isModifierHeld === true,
      ctrlKey: point.isControlHeld === true,
    }),
  );
}

/** 元素中心点。 */
export function centerOf(element: Element): Point {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / HALF, y: box.top + box.height / HALF };
}

/** 在元素上的 `from` 处按下，先挪过拖动阈值，再移到 `to`，不松手。 */
export function pressAndDrag(element: Element, from: Point, to: Point): void {
  firePointer('pointerdown', element, from);
  firePointer('pointermove', window, { x: from.x, y: from.y + PAST_THRESHOLD_PX });
  firePointer('pointermove', window, to);
}

/** 拖动中把指针移到 `to`。 */
export function movePointer(to: Point): void {
  firePointer('pointermove', window, to);
}

/** 在 `at` 松手。 */
export function releasePointer(at: Point): void {
  firePointer('pointerup', window, at);
}
