import { useLayoutEffect, useState, type RefObject } from 'react';
import type { PixelSize } from './edge-popover.ts';

/** 元素的像素大小，窗口变了就跟着变。 */
export function useElementSize(ref: RefObject<HTMLElement | null>): PixelSize {
  const [size, setSize] = useState<PixelSize>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    setSize({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(() =>
      setSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}
