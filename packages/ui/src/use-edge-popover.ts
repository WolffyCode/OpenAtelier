import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { WindowEdge } from '@openatelier/sdk';
import { playEdgePopover } from './edge-popover.ts';
import type { PlaceMenu } from './popup-menu.tsx';

// 从贴边那一条弹出的东西在 React 里怎么开、怎么关（需求 0191、0196）。进了 ui 就是插件接口的一部分：只加不改。

/** 弹出的东西摆在哪：`undefined` 是还没量好。 */
type PopoverPosition = { readonly left: number; readonly top: number } | undefined;

/**
 * 从贴边那一条弹出的东西：打开时量好大小，按 `place` 摆好，从 `edge` 那边长出来；返回摆好的位置。
 * 只在打开时摆一次：开着时那一条不会挪（那一条要挪之前先收起从它弹出的东西），里面的内容每次变化都重摆就会跳。
 */
export function usePlacedPopover(
  ref: RefObject<HTMLElement | null>,
  input: { readonly edge: WindowEdge; readonly place: PlaceMenu },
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
    playEdgePopover(element, edge, true);
  }, [ref, edge]);
  return position;
}

/** `isClosing` 变成真时缩回 `edge` 那边，播完调 `onExited`，由调用方把它拿掉。 */
export function useShrinkIntoEdge(
  ref: RefObject<HTMLElement | null>,
  input: { readonly edge: WindowEdge; readonly isClosing: boolean; readonly onExited: () => void },
): void {
  const { edge, isClosing, onExited } = input;
  useEffect(() => {
    const element = ref.current;
    if (!isClosing || element === null) {
      return undefined;
    }
    const animation = playEdgePopover(element, edge, false);
    animation.addEventListener('finish', onExited);
    return () => animation.removeEventListener('finish', onExited);
  }, [ref, edge, isClosing, onExited]);
}

/** 一个弹出的东西此刻画不画、在不在缩回去。 */
export interface PopoverPresence {
  /** 要画：开着，或者正在缩回去。 */
  readonly isMounted: boolean;
  /** 关了、正在缩回去：交给 {@link useShrinkIntoEdge}。 */
  readonly isClosing: boolean;
  /** 缩回去的动画播完：拿掉。 */
  readonly onExited: () => void;
  /** 拿来当 key：缩回去的半路又打开就换一个新元素重新长出来，不接着停在缩没了的最后一帧。 */
  readonly generation: number;
}

/**
 * 开着就画、关掉先缩回去再拿掉（需求 0191：找卡片面板、小地图）。`isOpen` 是开没开，从 true 变 false 时
 * `isClosing` 为真、元素留着，等 `onExited` 才拿掉。
 */
export function usePopoverPresence(isOpen: boolean): PopoverPresence {
  const [wasOpen, setWasOpen] = useState(isOpen);
  const [isLeaving, setIsLeaving] = useState(false);
  const [generation, setGeneration] = useState(0);
  // 开关一变就在这次画的时候改（React 的「属性变了跟着改状态」写法），不等 effect，免得先画出错的一帧
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    setIsLeaving(!isOpen);
    if (isOpen && isLeaving) {
      setGeneration(generation + 1);
    }
  }
  const onExited = useCallback(() => setIsLeaving(false), []);
  const isClosing = !isOpen && isLeaving;
  return { isMounted: isOpen || isClosing, isClosing, onExited, generation };
}
