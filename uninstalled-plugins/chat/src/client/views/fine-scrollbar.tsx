import { joinClassNames } from '@openatelier/ui';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  scrollTopAfterDrag,
  scrollTopAt,
  thumbOf,
  type ScrollState,
  type ScrollThumb,
} from '../models/scroll-thumb.ts';
import styles from './fine-scrollbar.module.css';

// 滚完再亮这么久
const AFTERGLOW_MS = 900;

function scrollStateOf(element: HTMLElement): ScrollState {
  const { scrollTop, scrollHeight, clientHeight } = element;
  return { scrollTop, scrollHeight, clientHeight };
}

/** 跟着滚动区域走的滑块：滚了、区域或内容变大变小都重算；滚完一会儿暗下去。 */
function useThumb(scrollRef: RefObject<HTMLElement | null>) {
  const [thumb, setThumb] = useState<ScrollThumb | null>(null);
  const [isScrolling, setScrolling] = useState(false);
  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => setThumb(thumbOf(scrollStateOf(element)));
    const onScroll = () => {
      update();
      setScrolling(true);
      clearTimeout(timer);
      timer = setTimeout(() => setScrolling(false), AFTERGLOW_MS);
    };
    const observer = new ResizeObserver(update);
    [element, ...element.children].forEach((each) => observer.observe(each));
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      element.removeEventListener('scroll', onScroll);
    };
  }, [scrollRef]);
  return { thumb, isScrolling };
}

/**
 * 浮在内容上面的细滚动条，不占宽度：平时一根 3px 的细线，滚动时亮一点，鼠标靠近变粗、能拖，点空处跳过去。
 * 内容放得下时没有。滚动区域要藏掉自己的滚动条，它跟滚动区域在同一个定位的框里、一样高。
 */
export function FineScrollbar(props: {
  readonly scrollRef: RefObject<HTMLElement | null>;
}): ReactNode {
  const { scrollRef } = props;
  const { thumb, isScrolling } = useThumb(scrollRef);
  const dragRef = useRef<{ y: number; state: ScrollState; thumb: ScrollThumb } | null>(null);
  const [isDragging, setDragging] = useState(false);
  if (thumb === null) {
    return null;
  }
  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const element = scrollRef.current;
    if (element === null) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const pointerY = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const isOnThumb = pointerY >= thumb.top && pointerY <= thumb.top + thumb.height;
    if (!isOnThumb) {
      element.scrollTop = scrollTopAt(scrollStateOf(element), thumb, pointerY);
    }
    dragRef.current = { y: event.clientY, state: scrollStateOf(element), thumb };
    setDragging(true);
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (start !== null && scrollRef.current !== null) {
      const distance = event.clientY - start.y;
      scrollRef.current.scrollTop = scrollTopAfterDrag(start.state, start.thumb, distance);
    }
  };
  const endDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };
  return (
    <div
      className={joinClassNames(
        styles.track,
        isScrolling && styles.scrolling,
        isDragging && styles.dragging,
      )}
      aria-hidden
      onPointerDown={startDrag}
      onPointerMove={drag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onWheel={(event) => scrollRef.current?.scrollBy({ top: event.deltaY })}
    >
      <i style={{ height: thumb.height, transform: `translateY(${thumb.top}px)` }} />
    </div>
  );
}
