import type { ContentFit } from './content-fit.ts';
import type { ContentSize } from './web-view.ts';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import styles from './card-box.module.css';

function useContentPixels(): {
  readonly bodyRef: RefObject<HTMLDivElement | null>;
  readonly pixels: { readonly width: number; readonly height: number };
} {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [pixels, setPixels] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const body = bodyRef.current;
    if (body === null) {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) {
        setPixels({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return { bodyRef, pixels };
}

/**
 * 卡的框和内容区，铺满外面给的地方。画布的卡在里面加标题栏、外面加拖动和缩放；设置的卡什么都不加（需求 0048）。
 * 有焦点时的边框看外面那个元素的 `data-focused`。`fit` 是 `content` 时不铺满、按内容长高，交给内容的高是 0（需求 0270）。
 */
export function CardBox(props: {
  readonly header?: ReactNode;
  /** 这张卡占几列几行，跟量出来的像素一起交给内容；不在画布格子上的给 0。 */
  readonly cells: Pick<ContentSize, 'cols' | 'rows'>;
  readonly renderContent: (size: ContentSize) => ReactNode;
  /** 盖在框里最上面的东西。 */
  readonly children?: ReactNode;
  /** 照外框画（默认）还是按内容长高，见 {@link ContentFit}。 */
  readonly fit?: ContentFit;
}): ReactNode {
  const { cells, fit = 'frame' } = props;
  const { bodyRef, pixels } = useContentPixels();
  // 按内容长高时量出来的高是内容自己的高，再交回给内容就绕成一个圈：交 0
  const height = fit === 'content' ? 0 : pixels.height;
  return (
    <div className={styles.inner} data-card-inner data-fit={fit}>
      {props.header}
      <div className={styles.body} ref={bodyRef} data-card-body>
        {props.renderContent({ width: pixels.width, height, cols: cells.cols, rows: cells.rows })}
      </div>
      {props.children}
    </div>
  );
}
