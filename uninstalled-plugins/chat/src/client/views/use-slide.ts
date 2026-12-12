import { useLayoutEffect, useRef, type RefObject } from 'react';

const SLIDE_MS = 560;
const SLIDE_EASE = 'cubic-bezier(.22,.9,.24,1)';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/**
 * `layout` 变了、元素跟着换了位置时，从旧位置滑到新位置：元素还是那一个，焦点、光标、没发完的字都不受影响。
 * 系统设了减少动态效果时直接到位。
 */
export function useSlideOnLayoutChange(ref: RefObject<HTMLElement | null>, layout: string): void {
  const lastRef = useRef<{ readonly layout: string; readonly top: number } | null>(null);
  // 每次画完都记下现在在哪：下一次换布局时，这就是旧位置
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    const last = lastRef.current;
    const { top } = element.getBoundingClientRect();
    lastRef.current = { layout, top };
    const isMoved = last !== null && last.layout !== layout && last.top !== top;
    if (isMoved && !window.matchMedia(REDUCED_MOTION).matches) {
      element.animate(
        [{ transform: `translateY(${last.top - top}px)` }, { transform: 'translateY(0)' }],
        { duration: SLIDE_MS, easing: SLIDE_EASE },
      );
    }
  });
}
