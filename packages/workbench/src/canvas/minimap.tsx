import type { CardState } from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { beginPointerDrag } from '../drag/pointer-drag.ts';
import { messages } from '../messages.ts';
import styles from './canvas.module.css';

const IDLE_MS = 900;
const PERCENT = 100;
const HALF = 2;
const SCROLLBAR_ROLE = 'scrollbar';
const HORIZONTAL = 'horizontal';

interface ScrollMetrics {
  readonly scrollLeft: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

const NOT_SCROLLED: ScrollMetrics = { scrollLeft: 0, scrollWidth: 1, clientWidth: 0 };

function percent(part: number, whole: number): string {
  return `${Math.min(PERCENT, (part / whole) * PERCENT)}%`;
}

// 滚动时浮出来，停下一会儿后隐去；鼠标停在上面时不隐去
function useScrollReveal(viewportRef: RefObject<HTMLDivElement | null>): {
  readonly scroll: ScrollMetrics;
  readonly isVisible: boolean;
  readonly setHovered: (isHovered: boolean) => void;
} {
  const [scroll, setScroll] = useState(NOT_SCROLLED);
  const [isVisible, setVisible] = useState(false);
  const isHoveredRef = useRef(false);
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return undefined;
    }
    let hideTimer = 0;
    const handleScroll = (): void => {
      setScroll({
        scrollLeft: viewport.scrollLeft,
        scrollWidth: Math.max(1, viewport.scrollWidth),
        clientWidth: viewport.clientWidth,
      });
      setVisible(true);
      clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => setVisible(isHoveredRef.current), IDLE_MS);
    };
    viewport.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      viewport.removeEventListener('scroll', handleScroll);
      clearTimeout(hideTimer);
    };
  }, [viewportRef]);
  const setHovered = (isHovered: boolean): void => {
    isHoveredRef.current = isHovered;
    if (!isHovered) {
      setVisible(false);
    }
  };
  return { scroll, isVisible, setHovered };
}

function scrollToPointer(viewport: HTMLElement | null, track: HTMLElement, clientX: number): void {
  if (viewport === null) {
    return;
  }
  const bounds = track.getBoundingClientRect();
  const ratio = Math.min(Math.max((clientX - bounds.left) / bounds.width, 0), 1);
  viewport.scrollLeft = ratio * viewport.scrollWidth - viewport.clientWidth / HALF;
}

function MinimapTrack(props: {
  readonly cards: readonly CardState[];
  readonly columns: number;
  readonly scroll: ScrollMetrics;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { cards, columns, scroll, viewportRef } = props;
  const text = useText(messages);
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
      aria-valuenow={Math.round(scroll.scrollLeft)}
      aria-label={text.minimap}
      title={text.minimap}
      onPointerDown={handlePointerDown}
    >
      {cards.map((card) => (
        <i
          key={card.id}
          className={styles.minimapBlock}
          style={{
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
          left: percent(scroll.scrollLeft, scroll.scrollWidth),
          width: percent(scroll.clientWidth, scroll.scrollWidth),
        }}
      />
    </div>
  );
}

/** 滑动画布时浮出来的缩略滚动条：画着各张卡的位置和当前看到的范围，点、拖都能滚动。 */
export function Minimap(props: {
  readonly cards: readonly CardState[];
  readonly columns: number;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly centerX: number;
}): ReactNode {
  const { scroll, isVisible, setHovered } = useScrollReveal(props.viewportRef);
  return (
    <div
      className={styles.minimapFloat}
      data-visible={isVisible}
      style={{ left: props.centerX }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <MinimapTrack
        cards={props.cards}
        columns={props.columns}
        scroll={scroll}
        viewportRef={props.viewportRef}
      />
    </div>
  );
}
