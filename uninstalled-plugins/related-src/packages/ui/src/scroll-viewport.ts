import { useLayoutEffect, useState, type RefObject } from 'react';

/** 一个滚动区域此刻的视野：滚到哪、看得见多宽多高（扣掉滚动条）。 */
export interface ScrollViewport {
  readonly scrollTop: number;
  readonly width: number;
  readonly height: number;
}

const NO_VIEWPORT: ScrollViewport = { scrollTop: 0, width: 0, height: 0 };

/** 这个滚动区域现在的视野。 */
export function scrollViewportOf(element: HTMLElement): ScrollViewport {
  return { scrollTop: element.scrollTop, width: element.clientWidth, height: element.clientHeight };
}

/**
 * 一个滚动区域此刻的视野，滚动和大小变了都更新：行高固定的列表、格子按它算只画看得见的那些（文件选择器、目录树、看文件）。
 * 滚动区域跟着组件一起挂上，不中途换。
 */
export function useScrollViewport(scrollerRef: RefObject<HTMLElement | null>): ScrollViewport {
  const [viewport, setViewport] = useState(NO_VIEWPORT);
  useLayoutEffect(() => {
    const element = scrollerRef.current;
    if (element === null) {
      return undefined;
    }
    const measure = (): void => setViewport(scrollViewportOf(element));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [scrollerRef]);
  return viewport;
}
