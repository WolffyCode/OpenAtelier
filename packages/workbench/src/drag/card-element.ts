import type { PixelRect } from '../canvas/grid-geometry.ts';

/**
 * 拖着的卡最大多大（需求 0014）：大卡缩到这么大跟着指针走，底下的卡、缝、落点框才看得见；本来就小的不缩。
 * 落点框照样按原来的大小画。
 */
const LIFTED_MAX = { width: 300, height: 220 } as const;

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

/** 这个事件目标是不是落在某张卡上（卡外的空白、画布背景都算不是）。 */
export function isInsideCard(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CARD_SELECTOR) !== null;
}

// 卡的内容区由 CardBox 标上（card/card-box.tsx）：画布上的卡和设置里的卡都是它画的
const CARD_BODY_SELECTOR = '[data-card-body]';

/** 这个事件目标是不是落在某张卡的内容区里（标题栏、缩放把手、卡外都算不是）。 */
export function isInsideCardBody(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CARD_BODY_SELECTOR) !== null;
}

/**
 * 把一张卡的元素摆在某个像素位置：拖动、缩放中直接改 DOM，不等 React 重画，手感才跟得上指针。
 * 松手时也用它把卡摆到最终位置，这样 React 随后画出来的位置跟眼前的一样，不会闪一下。
 */
export function placeCardElement(element: HTMLElement, pixels: PixelRect): void {
  element.style.left = `${pixels.left}px`;
  element.style.top = `${pixels.top}px`;
  element.style.width = `${pixels.width}px`;
  element.style.height = `${pixels.height}px`;
}

/**
 * 结算刚写进 DOM 的位置：读一次布局，浏览器就把它记成过渡的起点。
 *
 * 不读这一下，接下来撤掉 `data-lifted`（恢复过渡）和落点位置会落在同一次样式计算里，
 * 浏览器还以为卡在拿起时的位置，于是从那儿滑过来——眼睛看到的就是「先闪回原处，再滑到落点」。
 */
export function settleCardElement(element: HTMLElement): void {
  element.getBoundingClientRect();
}

/**
 * 松手后让卡从眼前的位置（`from`）滑到 `to`，一边滑一边变回原来的大小。拖动中的卡带着 `data-lifted`，
 * 位置靠 translate 跟着指针：先撤掉 translate、把它摆在眼前的位置、读一次布局，再打开落地的过渡（`data-landing`）
 * 摆到 `to`、撤掉缩小，浏览器就从松手的地方滑过去，不会先闪回拿起时的位置。
 *
 * 滑完了自己把 `data-landing` 撤掉：撤早了（卡还带着 `data-lifted`）过渡会被掐断，卡一下子跳过去。
 * 没挪过地方时不会有过渡，标记留着，下次拖起来时由 {@link liftCardElement} 清掉。
 */
export function landCardElement(
  element: HTMLElement,
  move: { readonly from: PixelRect; readonly to: PixelRect },
): void {
  element.style.translate = '';
  placeCardElement(element, move.from);
  settleCardElement(element);
  element.dataset.landing = 'true';
  placeCardElement(element, move.to);
  element.style.scale = '';
  const clear = (event: TransitionEvent): void => {
    // 卡里面的东西也会冒泡上来，只认卡自己的那一次
    if (event.target !== element) {
      return;
    }
    Reflect.deleteProperty(element.dataset, 'landing');
    element.removeEventListener('transitionend', clear);
  };
  element.addEventListener('transitionend', clear);
}

/**
 * 拖起来：撤掉上一次落地留下的标记，这次拖动才是跟着指针走、没有过渡；大卡以按住的那一点（`grab`，在卡里的位置）
 * 为中心缩小到 {@link LIFTED_MAX} 以内（需求 0014）。
 */
export function liftCardElement(
  element: HTMLElement,
  grab: { readonly x: number; readonly y: number },
): void {
  Reflect.deleteProperty(element.dataset, 'landing');
  const { width, height } = element.getBoundingClientRect();
  const scale = Math.min(1, LIFTED_MAX.width / width, LIFTED_MAX.height / height);
  element.style.transformOrigin = `${String(grab.x)}px ${String(grab.y)}px`;
  element.style.scale = String(scale);
}

/** 拖动中跟着指针走：只改 translate；缩小以按住的那一点为原点，跟着走不影响它。 */
export function followPointer(
  element: HTMLElement,
  offset: { readonly x: number; readonly y: number },
): void {
  element.style.translate = `${String(offset.x)}px ${String(offset.y)}px`;
}
