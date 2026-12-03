import {
  clampResize,
  PIN_MAX_COLS,
  rectsBesides,
  rightEdgeOf,
  scrollRectsOf,
  VISIBLE_COLS,
  zoneColumnCount,
  type CardState,
  type GridCell,
  type GridRect,
  type ResizeEdge,
} from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { CardActions } from '../card/card-actions.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { gridLineNearPoint, rectToPixels, type GridMetrics } from '../canvas/grid-geometry.ts';
import { beginPointerDrag } from './pointer-drag.ts';

// 双击右边时最远伸到哪条竖线。滚动画布往右无限延伸，照界面稿 extendEdge：伸到当前这一屏的右边，
// 或者更右边那张卡的右边；固定的卡伸到固定区的最大宽度
function extendRightLine(card: CardState, environment: CanvasEnvironment): number {
  if (card.isPinned) {
    return PIN_MAX_COLS;
  }
  const { cards } = environment.canvas.getState();
  const viewEnd = environment.currentViewCol() + VISIBLE_COLS - zoneColumnCount(cards);
  return Math.max(rightEdgeOf(scrollRectsOf(cards)), viewEnd);
}

function farTarget(rect: GridRect, edge: ResizeEdge, rightLine: number): GridCell {
  const right = edge.includes('e') ? rightLine : rect.col + rect.w;
  const bottom = edge.includes('s') ? GRID_ROWS : rect.row + rect.h;
  return { col: edge.includes('w') ? 0 : right, row: edge.includes('n') ? 0 : bottom };
}

function placeElement(element: HTMLElement, rect: GridRect, metrics: GridMetrics): void {
  const pixels = rectToPixels(rect, metrics);
  element.style.left = `${pixels.left}px`;
  element.style.top = `${pixels.top}px`;
  element.style.width = `${pixels.width}px`;
  element.style.height = `${pixels.height}px`;
}

function isSameRect(first: GridRect, second: GridRect): boolean {
  return (
    first.col === second.col &&
    first.row === second.row &&
    first.w === second.w &&
    first.h === second.h
  );
}

function clampFor(card: CardState, environment: CanvasEnvironment, edge: ResizeEdge) {
  const others = rectsBesides(environment.canvas.getState().cards, card);
  const rightLimit = card.isPinned ? PIN_MAX_COLS : Number.POSITIVE_INFINITY;
  return (target: GridCell): GridRect =>
    clampResize({ original: card.rect, edge, target, others, rightLimit });
}

/** 缩放卡片的两种方式。 */
export interface CardResizing {
  /** 拖边或角：只沿被拖的边伸缩，碰到邻居或画布边就停；拖动中直接改 DOM，松手才发命令。 */
  readonly startResize: (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => void;
  /** 双击边或角：往空白处一直伸到碰到邻居或画布边。 */
  readonly extendEdge: (edge: ResizeEdge) => void;
}

/** 缩放卡片。 */
export function useCardResize(card: CardState, actions: CardActions): CardResizing {
  const environment = useCanvasEnvironment();
  const extendEdge = useCallback(
    (edge: ResizeEdge) => {
      const target = farTarget(card.rect, edge, extendRightLine(card, environment));
      const rect = clampFor(card, environment, edge)(target);
      actions.run(environment.canvas.dispatch('resizeCard', { cardId: card.id, rect }));
    },
    [card, actions, environment],
  );
  const startResize = useCallback(
    (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => {
      event.stopPropagation();
      const element = event.currentTarget.closest<HTMLElement>('[data-card-id]');
      const space = card.isPinned ? environment.areaRef.current : environment.viewportRef.current;
      if (element === null || space === null) {
        return;
      }
      const clamp = clampFor(card, environment, edge);
      let resized = card.rect;
      const restore = (): void => {
        element.dataset.resizing = 'false';
        placeElement(element, card.rect, environment.metrics);
      };
      beginPointerDrag(event, {
        start: () => {
          element.dataset.resizing = 'true';
        },
        move: (moveEvent) => {
          const bounds = space.getBoundingClientRect();
          const scrollLeft = card.isPinned ? 0 : space.scrollLeft;
          const x = moveEvent.clientX - bounds.left + scrollLeft;
          resized = clamp(
            gridLineNearPoint(x, moveEvent.clientY - bounds.top, environment.metrics),
          );
          placeElement(element, resized, environment.metrics);
        },
        drop: () => {
          element.dataset.resizing = 'false';
          if (isSameRect(resized, card.rect)) {
            return;
          }
          // 命令被拒时 React 的位置没变、不会重画，要自己把 DOM 改回去
          const resizing = environment.canvas.dispatch('resizeCard', {
            cardId: card.id,
            rect: resized,
          });
          actions.run(
            resizing.catch((error: unknown) => {
              restore();
              throw error;
            }),
          );
        },
        cancel: restore,
      });
    },
    [card, actions, environment],
  );
  return { startResize, extendEdge };
}
