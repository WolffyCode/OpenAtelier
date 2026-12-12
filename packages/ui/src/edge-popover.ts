import { MOTION_EASING, prefersReducedMotion } from './motion.ts';
import type { PlaceMenu } from './popup-menu.tsx';

// 从贴着窗口某条边的一条上弹出的东西：摆在哪、怎么长出来和缩回去（需求 0195、0196）。
// 只认「贴着哪条边、那一条和按钮的框」，不认是谁画的那一条。进了 ui 就是插件接口的一部分：只加不改。

/** 一条贴着的窗口边。贴左右两边的竖着摆。 */
export type WindowEdge = 'top' | 'bottom' | 'left' | 'right';

/** 一块矩形：左上角和宽高，单位是像素。坐标系由用它的地方定，字段名或注释里写明。 */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 一块的宽高，单位是像素。 */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

// 弹出的东西离那一条这么远
const POPOVER_GAP = 6;
// 弹出的东西离窗口边至少这么远
const POPOVER_SCREEN_MARGIN = 8;
const HALF = 2;

/** 贴左右两边时竖着摆。 */
export function isVerticalEdge(edge: WindowEdge): boolean {
  return edge === 'left' || edge === 'right';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 从贴边的一条上弹出的东西（菜单、列表、面板、小地图）放在哪（设计第 10.2 节）：往窗口里面弹，那一条在下面就往上、
 * 在上面就往下、竖着贴边的往旁边；跟那一条同一侧对齐，那一条在边上的哪一半就往哪一半靠，不会伸出窗口。
 * `bar` 是那一条的框，`anchor` 是点开它的那个按钮的框，`popup` 是弹出的东西多大，`screen` 是窗口多大，都是视口坐标。
 */
export function popoverPlacement(input: {
  readonly edge: WindowEdge;
  readonly bar: PixelRect;
  readonly anchor: PixelRect;
  readonly popup: PixelSize;
  readonly screen: PixelSize;
}): { readonly x: number; readonly y: number } {
  const { edge, bar, anchor, popup, screen } = input;
  const maxX = screen.width - popup.width - POPOVER_SCREEN_MARGIN;
  const maxY = screen.height - popup.height - POPOVER_SCREEN_MARGIN;
  if (isVerticalEdge(edge)) {
    const x = edge === 'left' ? bar.x + bar.width + POPOVER_GAP : bar.x - POPOVER_GAP - popup.width;
    const y = anchor.y + anchor.height / HALF - popup.height / HALF;
    return {
      x: clamp(x, POPOVER_SCREEN_MARGIN, maxX),
      y: clamp(y, POPOVER_SCREEN_MARGIN, maxY),
    };
  }
  const y =
    edge === 'bottom' ? bar.y - POPOVER_GAP - popup.height : bar.y + bar.height + POPOVER_GAP;
  const isOnRightHalf = bar.x + bar.width / HALF > screen.width / HALF;
  const x = isOnRightHalf ? bar.x + bar.width - popup.width : bar.x;
  return {
    x: clamp(x, POPOVER_SCREEN_MARGIN, maxX),
    y: clamp(y, POPOVER_SCREEN_MARGIN, maxY),
  };
}

function boxOf(element: Element): PixelRect {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}

/**
 * 从贴边那一条上 `anchor` 那个按钮弹出的东西放在哪（{@link popoverPlacement}）。弹出时才量那一条和按钮的框；
 * 没有那一条或按钮就放在窗口左上角。
 */
export function placeFromBar(
  bar: Element | null,
  anchor: Element | null,
  edge: WindowEdge,
): PlaceMenu {
  return (popup) => {
    if (bar === null || anchor === null) {
      return { left: 0, top: 0 };
    }
    const { x, y } = popoverPlacement({
      edge,
      bar: boxOf(bar),
      anchor: boxOf(anchor),
      popup,
      screen: { width: window.innerWidth, height: window.innerHeight },
    });
    return { left: x, top: y };
  };
}

// 长出来、缩回去（设计第 10.2 节）：从那一条那一侧挪过来 8 像素、从 96% 放到原大，同时淡入；收起时倒着播、快一点。
// 只动 transform 和 opacity
const OFFSET_PX = 8;
const GROW_FROM_SCALE = 0.96;
const OPEN_MS = 160;
const CLOSE_MS = 120;

const OFFSET_BY_EDGE: Readonly<Record<WindowEdge, { readonly x: number; readonly y: number }>> = {
  bottom: { x: 0, y: OFFSET_PX },
  top: { x: 0, y: -OFFSET_PX },
  left: { x: -OFFSET_PX, y: 0 },
  right: { x: OFFSET_PX, y: 0 },
};

/**
 * 播一次从 `edge` 那一侧长出来（`isOpening`）或缩回去的动画，返回这次动画；缩回去的停在最后一帧，等调用方把元素拿掉。
 * 系统开了「减少动态效果」时只淡入淡出（需求 0196）。
 */
export function playEdgePopover(
  element: HTMLElement,
  edge: WindowEdge,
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
