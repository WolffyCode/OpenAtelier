import { MOTION_EASING, prefersReducedMotion } from '../motion.ts';
import type { IslandEdge } from './island-geometry.ts';

// 从浮岛弹出的东西长出来、缩回去（设计第 10.2 节）：从浮岛那一侧挪过来 8 像素、从 96% 放到原大，同时淡入；
// 收起时倒着播、快一点。只动 transform 和 opacity
const OFFSET_PX = 8;
const GROW_FROM_SCALE = 0.96;
const OPEN_MS = 160;
const CLOSE_MS = 120;

const OFFSET_BY_EDGE: Readonly<Record<IslandEdge, { readonly x: number; readonly y: number }>> = {
  bottom: { x: 0, y: OFFSET_PX },
  top: { x: 0, y: -OFFSET_PX },
  left: { x: -OFFSET_PX, y: 0 },
  right: { x: OFFSET_PX, y: 0 },
};

/**
 * 播一次从浮岛长出来（`isOpening`）或缩回浮岛里的动画，返回这次动画；缩回去的停在最后一帧，等调用方把元素拿掉。
 * `edge` 是浮岛贴着的那条边：东西从那一侧长出来。系统开了「减少动态效果」时只淡入淡出。
 * 菜单、画布列表、改名面板、找卡片面板、小地图都用它（需求 0196）。
 */
export function playIslandPopover(
  element: HTMLElement,
  edge: IslandEdge,
  isOpening: boolean,
): Animation {
  const { x, y } = OFFSET_BY_EDGE[edge];
  const isReduced = prefersReducedMotion();
  const hidden: Keyframe = isReduced
    ? { opacity: 0 }
    : {
        opacity: 0,
        transform: `translate(${String(x)}px, ${String(y)}px) scale(${String(GROW_FROM_SCALE)})`,
      };
  const shown: Keyframe = isReduced ? { opacity: 1 } : { opacity: 1, transform: 'none' };
  element.style.transformOrigin = edge;
  return element.animate(isOpening ? [hidden, shown] : [shown, hidden], {
    duration: isOpening ? OPEN_MS : CLOSE_MS,
    easing: MOTION_EASING,
    fill: isOpening ? 'none' : 'forwards',
  });
}
