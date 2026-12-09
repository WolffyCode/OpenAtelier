import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { IslandEdge } from './island-geometry.ts';
import { playIslandPopover } from './island-motion.ts';

/** 量好大小以后弹出的东西的左上角放在哪：浮岛那边按它的位置算好（`islandPopoverPlacement`）。 */
export type PlacePopover = (size: { readonly width: number; readonly height: number }) => {
  readonly left: number;
  readonly top: number;
};

/** 弹出的东西摆在哪：`undefined` 是还没量好。 */
type PopoverPosition = { readonly left: number; readonly top: number } | undefined;

/**
 * 从浮岛弹出的东西（需求 0196）：打开时量好大小，摆到浮岛朝画布里面那一侧，从浮岛那边长出来；返回摆好的位置。
 * 只在打开时摆一次：开着时浮岛不会挪（拖浮岛、收成圆点、开设置都会先收起它），里面的内容每次变化都重摆就会跳。
 */
export function usePlacedFromIsland(
  ref: RefObject<HTMLElement | null>,
  input: { readonly edge: IslandEdge; readonly place: PlacePopover },
): PopoverPosition {
  const { edge } = input;
  const placeRef = useRef(input.place);
  const [position, setPosition] = useState<PopoverPosition>();
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    setPosition(placeRef.current({ width: element.offsetWidth, height: element.offsetHeight }));
    playIslandPopover(element, edge, true);
  }, [ref, edge]);
  return position;
}

/** `isClosing` 变成真时缩回浮岛里，播完调 `onExited`，由调用方把它拿掉。 */
export function useShrinkIntoIsland(
  ref: RefObject<HTMLElement | null>,
  input: { readonly edge: IslandEdge; readonly isClosing: boolean; readonly onExited: () => void },
): void {
  const { edge, isClosing, onExited } = input;
  useEffect(() => {
    const element = ref.current;
    if (!isClosing || element === null) {
      return undefined;
    }
    const animation = playIslandPopover(element, edge, false);
    animation.addEventListener('finish', onExited);
    return () => animation.removeEventListener('finish', onExited);
  }, [ref, edge, isClosing, onExited]);
}
