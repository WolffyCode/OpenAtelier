import {
  useLayoutEffect,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { beginPointerDrag } from '../drag/pointer-drag.ts';
import styles from './settings.module.css';

const PERCENT = 100;
const HALF = 2;
const SCROLLBAR_ROLE = 'scrollbar';
const HORIZONTAL = 'horizontal';

function percent(part: number, whole: number): string {
  return `${Math.min(PERCENT, (part / whole) * PERCENT)}%`;
}

// 画布区横着滚到哪了；画布多长、看得见多宽由画布布局给，滚动位置只有视口自己知道
function useScrollLeft(viewportRef: RefObject<HTMLDivElement | null>): number {
  const [scrollLeft, setScrollLeft] = useState(0);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return undefined;
    }
    const update = (): void => setScrollLeft(viewport.scrollLeft);
    update();
    viewport.addEventListener('scroll', update, { passive: true });
    return () => viewport.removeEventListener('scroll', update);
  }, [viewportRef]);
  return scrollLeft;
}

function scrollToPointer(viewport: HTMLElement | null, track: HTMLElement, clientX: number): void {
  if (viewport === null) {
    return;
  }
  const bounds = track.getBoundingClientRect();
  const ratio = Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1);
  viewport.scrollLeft = ratio * viewport.scrollWidth - viewport.clientWidth / HALF;
}

/** 缩略图里的一块：位置和大小都是占整张图的比例。 */
export interface MinimapBlock {
  readonly key: string;
  /** CSS 颜色。 */
  readonly color: string;
  readonly isFocused: boolean;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 状态栏里的缩略滚动条：各张卡按它的颜色画（选中的那张不透明、带白边），这一屏的范围是一块亮的玻璃框，
 * 点、拖都能滚动（需求 0012、0013）。画布和设置共用（需求 0048）。`contentWidth` 是能滚的整个宽，
 * `viewWidth` 是看得见的宽，都是像素。
 */
export function Minimap(props: {
  readonly label: string;
  readonly blocks: readonly MinimapBlock[];
  readonly contentWidth: number;
  readonly viewWidth: number;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { label, blocks, contentWidth, viewportRef } = props;
  const scrollLeft = useScrollLeft(viewportRef);
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    const track = event.currentTarget;
    scrollToPointer(viewportRef.current, track, event.clientX);
    beginPointerDrag(event, {
      start: () => undefined,
      move: (moveEvent) => scrollToPointer(viewportRef.current, track, moveEvent.clientX),
      drop: () => undefined,
      cancel: () => undefined,
    });
  };
  return (
    <div
      className={styles.minimap}
      role={SCROLLBAR_ROLE}
      aria-orientation={HORIZONTAL}
      aria-valuenow={Math.round(scrollLeft)}
      aria-label={label}
      title={label}
      onPointerDown={handlePointerDown}
    >
      {blocks.map((block) => (
        <i
          key={block.key}
          className={styles.minimapBlock}
          data-focused={block.isFocused}
          style={{
            backgroundColor: block.color,
            left: percent(block.left, 1),
            width: percent(block.width, 1),
            top: percent(block.top, 1),
            height: percent(block.height, 1),
          }}
        />
      ))}
      <span
        className={styles.minimapFrame}
        style={{
          left: percent(scrollLeft, contentWidth),
          width: percent(props.viewWidth, contentWidth),
        }}
      />
    </div>
  );
}
