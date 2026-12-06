import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { layoutRows, visibleRows, type ListViewport } from './virtual-rows.ts';

/** 虚拟列表要的东西：每行的键、滚动区域、列表本身（滚动区域里列表上面可能还有别的）。 */
export interface VirtualRowsOptions {
  readonly keys: readonly string[];
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly estimatedHeight: number;
  readonly overscan: number;
}

/** 每行上带的属性：值是行的键，量高度时靠它认出是哪一行。 */
export const KEY_ATTRIBUTE = 'data-row-key';

/** 滚动区域里，列表那一段滚到哪、看得见多高。 */
function viewportOf(scroll: HTMLElement, list: HTMLElement | null): ListViewport {
  const listTop = list?.offsetTop ?? 0;
  return { scrollTop: scroll.scrollTop - listTop, height: scroll.clientHeight };
}

// 这一行从看得见的范围上面开始：它变高变矮会把下面看着的内容推上推下，滚动位置要跟着挪
function startsAboveViewport(row: Element, scroll: HTMLElement): boolean {
  return row.getBoundingClientRect().top < scroll.getBoundingClientRect().top;
}

/**
 * 记下一行量到的高度；它从看得见的范围上面开始时，滚动位置跟着挪同样多（第一次量到的跟估计的高度比）。
 * 返回高度变了没有。
 */
function applyMeasure(
  entry: ResizeObserverEntry,
  heights: Map<string, number>,
  layout: { readonly scroll: HTMLElement | null; readonly estimatedHeight: number },
): boolean {
  const { scroll } = layout;
  const key = entry.target.getAttribute(KEY_ATTRIBUTE);
  if (key === null) {
    return false;
  }
  const height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
  const previous = heights.get(key);
  if (previous === height) {
    return false;
  }
  heights.set(key, height);
  if (scroll !== null && startsAboveViewport(entry.target, scroll)) {
    scroll.scrollTop += height - (previous ?? layout.estimatedHeight);
  }
  return true;
}

// 量到一行变高或变矮：记下来；它整个在看得见的范围上面时，滚动位置跟着挪同样多，看着的那一条不跳。
// 观察器在第一次挂 ref 时就建好：ref 比 effect 先执行，等 effect 里再建会漏掉第一批行
function useRowMeasure(scrollRef: RefObject<HTMLDivElement | null>, estimatedHeight: number) {
  const heightsRef = useRef(new Map<string, number>());
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());
  const observerRef = useRef<ResizeObserver | null>(null);
  const onResize = useCallback(
    (entries: readonly ResizeObserverEntry[]) => {
      const scroll = scrollRef.current;
      const changes = entries.map((entry) =>
        applyMeasure(entry, heightsRef.current, { scroll, estimatedHeight }),
      );
      if (changes.includes(true)) {
        setHeights(new Map(heightsRef.current));
      }
    },
    [scrollRef, estimatedHeight],
  );
  useEffect(() => () => observerRef.current?.disconnect(), []);
  const measureRef = useCallback(
    (node: HTMLElement | null) => {
      if (node === null) {
        return undefined;
      }
      observerRef.current ??= new ResizeObserver(onResize);
      const observer = observerRef.current;
      observer.observe(node);
      return () => observer.unobserve(node);
    },
    [onResize],
  );
  return { heights, measureRef };
}

/**
 * 只画看得见的那几行：返回要画的范围、看得见的是哪一段、每行的位置、整个列表的高度，以及挂在每行上量高度的 ref
 * （行上要带 `data-row-key`）。滚动时调 `onScroll` 更新看得见的范围。
 */
export function useVirtualRows(options: VirtualRowsOptions) {
  const { keys, scrollRef, listRef, estimatedHeight, overscan } = options;
  const [viewport, setViewport] = useState<ListViewport>({ scrollTop: 0, height: 0 });
  const { heights, measureRef } = useRowMeasure(scrollRef, estimatedHeight);
  const layout = useMemo(
    () => layoutRows(keys, heights, estimatedHeight),
    [keys, heights, estimatedHeight],
  );
  const onScroll = useCallback(() => {
    const scroll = scrollRef.current;
    if (scroll !== null) {
      setViewport(viewportOf(scroll, listRef.current));
    }
  }, [scrollRef, listRef]);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null) {
      return undefined;
    }
    const observer = new ResizeObserver(onScroll);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [scrollRef, onScroll]);
  return {
    layout,
    viewport,
    range: visibleRows(layout, viewport, overscan),
    measureRef,
    onScroll,
  };
}
