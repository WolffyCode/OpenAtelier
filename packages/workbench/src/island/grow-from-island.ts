import { useLayoutEffect, type RefObject } from 'react';
import { useCanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useUi } from '../ui-store.ts';
import type { IslandEdge } from './island-geometry.ts';
import { placeFromIsland } from './place-from-island.ts';

/** 浮岛那一条（不算圆点、拖动时的虚框；从浮岛长出来的东西也写 data-island-edge，不能只认这个属性）。 */
export const ISLAND_BAR_SELECTOR = '[data-island-layer] > [data-island-edge]';

/**
 * 画布区里从浮岛那一侧长出来的东西（找卡片面板、小地图，设计第 10.2 节）摆在哪：按浮岛此刻的框和浮岛上的
 * `anchorSelector`（点开它的按钮；不给就对着整条浮岛）用 `placeFromIsland` 算，换成画布区里的坐标直接写 left、top。
 * 浮岛停到别处、画布区变了大小、`remeasureKey` 变了（里面的东西变高变矮）才重摆，不在每帧里量。
 * 返回浮岛贴着哪条边：写进元素的 data-island-edge，`growFromIsland` 按它决定从哪边长出来。
 */
export function useGrowFromIsland(
  elementRef: RefObject<HTMLElement | null>,
  options: { readonly anchorSelector?: string } = {},
): IslandEdge {
  const { areaRef } = useCanvasEnvironment();
  const placement = useUi((state) => state.islandPlacement);
  const { anchorSelector } = options;
  useLayoutEffect(() => {
    const element = elementRef.current;
    const area = areaRef.current;
    if (element === null || area === null) {
      return;
    }
    const bar = element.ownerDocument.querySelector(ISLAND_BAR_SELECTOR);
    const anchor = anchorSelector === undefined ? bar : (bar?.querySelector(anchorSelector) ?? bar);
    const place = placeFromIsland({ current: bar }, { current: anchor ?? null }, placement.edge);
    const { left, top } = place({ width: element.offsetWidth, height: element.offsetHeight });
    const areaBox = area.getBoundingClientRect();
    element.style.left = `${String(left - areaBox.left)}px`;
    element.style.top = `${String(top - areaBox.top)}px`;
  }, [elementRef, areaRef, placement, anchorSelector]);
  return placement.edge;
}
