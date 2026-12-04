import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * `isRunning` 为真时每一帧调一次 `onFrame`：连线、跟着锚点走的面板要量页面上卡片和页签的位置，
 * 卡片在拖、画布在滚的时候也得跟上。不需要时不跑，平时不占开销。
 */
export function useFrameLoop(isRunning: boolean, onFrame: () => void): void {
  const onFrameRef = useRef(onFrame);
  useLayoutEffect(() => {
    onFrameRef.current = onFrame;
  });
  useEffect(() => {
    if (!isRunning) {
      return undefined;
    }
    let frame = 0;
    const step = (): void => {
      onFrameRef.current();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [isRunning]);
}
