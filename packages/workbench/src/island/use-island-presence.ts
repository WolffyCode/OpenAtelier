import { useCallback, useState } from 'react';

/** 一个从浮岛长出来的东西此刻画不画、在不在缩回去。 */
export interface IslandPresence {
  /** 要画：开着，或者正在缩回浮岛里。 */
  readonly isMounted: boolean;
  /** 关了、正在缩回去：交给 `useShrinkIntoIsland`。 */
  readonly isClosing: boolean;
  /** 缩回去的动画播完：拿掉。 */
  readonly onExited: () => void;
  /** 拿来当 key：缩回去的半路又打开就换一个新元素重新长出来，不接着停在缩没了的最后一帧。 */
  readonly generation: number;
}

/**
 * 开着就画、关掉先缩回浮岛再拿掉（需求 0191：找卡片面板、小地图）。`isOpen` 是开没开，从 true 变 false 时
 * `isClosing` 为真、元素留着，等 `onExited` 才拿掉。
 */
export function useIslandPresence(isOpen: boolean): IslandPresence {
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
