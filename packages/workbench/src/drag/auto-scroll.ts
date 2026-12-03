const EDGE_PX = 48;
const MAX_SPEED_PX = 22;
const DWELL_MS = 450;

// 指针离左右边缘多近：-1 贴着左边，1 贴着右边，0 不在边缘带里
function edgeDepth(pointerX: number, bounds: DOMRect): number {
  if (pointerX < bounds.left + EDGE_PX) {
    return -Math.min(1, (bounds.left + EDGE_PX - pointerX) / EDGE_PX);
  }
  if (pointerX > bounds.right - EDGE_PX) {
    return Math.min(1, (pointerX - (bounds.right - EDGE_PX)) / EDGE_PX);
  }
  return 0;
}

/**
 * 拖到画布左右边缘、停留一会儿后，画布自动往那边滚；滚了就调 `onScrolled` 重新算落点。
 * 要先停留，是免得拖着经过边缘时画布乱跑。返回停止的函数。
 */
export function startEdgeAutoScroll(
  viewport: HTMLElement,
  pointerX: () => number,
  onScrolled: () => void,
): () => void {
  let enteredAt: number | null = null;
  let frame = 0;
  const step = (now: number): void => {
    const depth = edgeDepth(pointerX(), viewport.getBoundingClientRect());
    if (depth === 0) {
      enteredAt = null;
    } else {
      enteredAt ??= now;
    }
    if (enteredAt !== null && now - enteredAt >= DWELL_MS) {
      const before = viewport.scrollLeft;
      viewport.scrollLeft += Math.round(depth * MAX_SPEED_PX);
      if (viewport.scrollLeft !== before) {
        onScrolled();
      }
    }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}
