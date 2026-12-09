import { islandPopoverPlacement, type IslandBox, type IslandEdge } from './island-geometry.ts';

/** 量好大小以后弹出的东西的左上角放在哪：浮岛那边按它的位置算好（`islandPopoverPlacement`）。 */
export type PlacePopover = (size: { readonly width: number; readonly height: number }) => {
  readonly left: number;
  readonly top: number;
};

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
): PlacePopover {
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
