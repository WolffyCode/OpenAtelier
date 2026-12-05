import { GRID_ROWS, type CardId } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import {
  useLayoutEffect,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { beginPointerDrag } from '../drag/pointer-drag.ts';
import { messages } from '../messages.ts';
import type { GridCard } from './card-layers.ts';
import styles from './canvas.module.css';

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

/**
 * 状态栏里的缩略滚动条：各张普通卡按它的颜色画（选中的那张不透明、带白边），这一屏的范围是一块亮的玻璃框，
 * 点、拖都能滚动（需求 0012、0013）。`contentWidth` 是整张滚动画布的宽，`viewWidth` 是画布区看得见的宽，都是像素。
 */
export function Minimap(props: {
  readonly cards: readonly GridCard[];
  readonly columns: number;
  readonly contentWidth: number;
  readonly viewWidth: number;
  readonly focusedCardId: CardId | null;
  /** 一张卡在缩略图里画什么颜色（CSS 值）。 */
  readonly colorOf: (card: GridCard) => string;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { cards, columns, contentWidth, viewportRef } = props;
  const text = useText(messages);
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
      aria-label={text.minimap}
      title={text.minimap}
      onPointerDown={handlePointerDown}
    >
      {cards.map((card) => (
        <i
          key={card.id}
          className={styles.minimapBlock}
          data-focused={card.id === props.focusedCardId}
          style={{
            backgroundColor: props.colorOf(card),
            left: percent(card.rect.col, columns),
            width: percent(card.rect.w, columns),
            top: percent(card.rect.row, GRID_ROWS),
            height: percent(card.rect.h, GRID_ROWS),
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
