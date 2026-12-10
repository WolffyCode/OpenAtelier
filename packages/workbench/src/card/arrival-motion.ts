import { useLayoutEffect, type RefObject } from 'react';
import type { Arrivals } from '../canvas/arrivals.ts';
import { MOTION_EASING, prefersReducedMotion } from '../motion.ts';

// 新卡出现、合并的过渡（需求 0218，设计第 10.6 节第 4 条）：只动 transform 和 opacity，起止在建卡、松手那一刻量好，
// 动画过程中不读布局、不走 React；will-change 只在动的时候加。系统开了「减少动态效果」只淡入淡出。

/** 新卡出现：从 96% 放大到 100%，同时淡入。 */
export const CARD_ENTER_MS = 180;
const CARD_ENTER_FROM_SCALE = 0.96;
/** 合并：小条飞进目标的页签条、缩小淡出；新页签淡入。 */
export const MERGE_MS = 200;
// 小条飞到页签条里缩成这么大
const MERGE_TO_SCALE = 0.6;
const ANIMATED_PROPERTIES = 'transform, opacity';
const HALF = 2;

/** 播一段动画，动的时候才加 will-change，播完、被打断都去掉。 */
function playAnimation(element: HTMLElement, keyframes: Keyframe[], duration: number): Animation {
  element.style.willChange = ANIMATED_PROPERTIES;
  const animation = element.animate(keyframes, { duration, easing: MOTION_EASING });
  const clearWillChange = (): void => {
    element.style.willChange = '';
  };
  animation.addEventListener('finish', clearWillChange);
  animation.addEventListener('cancel', clearWillChange);
  return animation;
}

/** 新卡出现的两帧：放大一点加淡入；减少动态效果时只淡入。 */
export function cardEnterKeyframes(isReduced: boolean): Keyframe[] {
  if (isReduced) {
    return [{ opacity: 0 }, { opacity: 1 }];
  }
  return [
    { opacity: 0, transform: `scale(${String(CARD_ENTER_FROM_SCALE)})` },
    { opacity: 1, transform: 'none' },
  ];
}

/**
 * 卡挂上时问一下是不是刚到的，是就播出现动画。播在卡框里那一层（`firstElementChild`，卡片框画的 `.inner`）：外面那层的
 * transform 是卡在世界里的位置，拖卡时直接改它，不能拿来做动画。
 */
export function useCardEnterMotion(
  frameRef: RefObject<HTMLElement | null>,
  cardId: string,
  arrivals: Arrivals,
): void {
  useLayoutEffect(() => {
    const inner = frameRef.current?.firstElementChild;
    if (!(inner instanceof HTMLElement) || !arrivals.take(cardId)) {
      return;
    }
    playAnimation(inner, cardEnterKeyframes(prefersReducedMotion()), CARD_ENTER_MS);
  }, [frameRef, cardId, arrivals]);
}

/** 并进来的页签挂上时淡入。 */
export function useTabArrivalMotion(
  tabRef: RefObject<HTMLElement | null>,
  tabId: string,
  arrivals: Arrivals,
): void {
  useLayoutEffect(() => {
    const tab = tabRef.current;
    if (tab === null || !arrivals.take(tabId)) {
      return;
    }
    playAnimation(tab, [{ opacity: 0 }, { opacity: 1 }], MERGE_MS);
  }, [tabRef, tabId, arrivals]);
}

function translate(x: number, y: number): string {
  return `translate(${String(x)}px, ${String(y)}px)`;
}

/**
 * 小条飞进页签条的两帧（屏幕坐标，小条是 `position: fixed`）：从此刻的位置飞到插入竖线那儿，缩小、淡出；左边对着竖线，
 * 竖着对齐竖线的中间。没有竖线（目标卡不在画面上）或减少动态效果时原地淡出。
 */
export function mergeFlyKeyframes(
  from: DOMRectReadOnly,
  to: DOMRectReadOnly | null,
  isReduced: boolean,
): Keyframe[] {
  const start = `${translate(from.left, from.top)} scale(1)`;
  if (to === null || isReduced) {
    return [
      { transform: start, opacity: 1 },
      { transform: start, opacity: 0 },
    ];
  }
  const endTop = to.top + to.height / HALF - (from.height * MERGE_TO_SCALE) / HALF;
  const end = `${translate(to.left, endTop)} scale(${String(MERGE_TO_SCALE)})`;
  return [
    { transform: start, opacity: 1 },
    { transform: end, opacity: 0 },
  ];
}

/**
 * 合并松手（需求 0218）：跟着指针的小条复制一份放到页面上（小条只有名字和一句提示，不复制卡本身的 DOM：被拖的卡里
 * 可能是很长的对话），飞到目标卡页签条里插进去的位置，播完拿掉。原来的小条随拖动状态清掉。
 */
export function flyMergeStrip(strip: HTMLElement, insertion: Element | null): void {
  const flyer = strip.cloneNode(true);
  if (!(flyer instanceof HTMLElement)) {
    return;
  }
  const keyframes = mergeFlyKeyframes(
    strip.getBoundingClientRect(),
    insertion?.getBoundingClientRect() ?? null,
    prefersReducedMotion(),
  );
  Reflect.deleteProperty(flyer.dataset, 'dragGhost');
  flyer.dataset.mergeFlyer = 'true';
  flyer.style.transformOrigin = '0 0';
  flyer.style.transform = 'none';
  strip.ownerDocument.body.append(flyer);
  const animation = playAnimation(flyer, keyframes, MERGE_MS);
  const remove = (): void => flyer.remove();
  animation.addEventListener('finish', remove);
  animation.addEventListener('cancel', remove);
}
