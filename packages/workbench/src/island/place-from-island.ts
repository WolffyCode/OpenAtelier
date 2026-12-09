import type { PlaceMenu } from '@openatelier/ui';
import { islandPopoverPlacement, type IslandBox, type IslandEdge } from './island-geometry.ts';

/** 浮岛那一条：从浮岛上的按钮往上找它。 */
export const ISLAND_SELECTOR = '[data-island-edge]';

function boxOf(element: Element): IslandBox {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}

/**
 * 从浮岛上 `anchor` 那个按钮弹出的东西放在哪：往画布里面弹、跟浮岛同侧对齐（`islandPopoverPlacement`）。
 * 弹出时才量浮岛和按钮的框；它们不在了就放在窗口左上角。
 */
export function placeFromIsland(
  bar: { readonly current: Element | null },
  anchor: { readonly current: Element | null },
  edge: IslandEdge,
): PlaceMenu {
  return (popup) => {
    if (bar.current === null || anchor.current === null) {
      return { left: 0, top: 0 };
    }
    const { x, y } = islandPopoverPlacement({
      edge,
      island: boxOf(bar.current),
      anchor: boxOf(anchor.current),
      popup,
      screen: { width: window.innerWidth, height: window.innerHeight },
    });
    return { left: x, top: y };
  };
}

/**
 * 从浮岛上一个按钮弹出的东西放在哪（`buttonSelector` 找那个按钮，比如找卡片的放大镜）：弹出时才去找按钮和浮岛，
 * 找不到就放在窗口左上角。⌘E 打开的找卡片面板也从放大镜那里出来。
 */
export function placeFromIslandButton(buttonSelector: string, edge: IslandEdge): PlaceMenu {
  return (popup) => {
    const button = document.querySelector(buttonSelector);
    const bar = button?.closest(ISLAND_SELECTOR) ?? null;
    return placeFromIsland({ current: bar }, { current: button }, edge)(popup);
  };
}
