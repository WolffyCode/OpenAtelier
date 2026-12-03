import {
  scrollCanvasColumnCount,
  scrollRectsOf,
  VISIBLE_COLS,
  zoneColumnCount,
  type CanvasHandle,
  type CanvasState,
  type CardState,
} from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { joinClassNames, useModelState, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { CardFrame, type CardPlacement } from '../card/card-frame.tsx';
import { beginPointerDrag } from '../drag/pointer-drag.ts';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { CanvasEnvironmentContext, useCanvasEnvironment } from './canvas-environment.ts';
import {
  useCanvasScroll,
  useElementSize,
  useEscapeToRestore,
  useWheelToHorizontal,
} from './canvas-hooks.ts';
import styles from './canvas.module.css';
import { createDragStore, DragStoreContext } from './drag-store.ts';
import { DragGhost, DropPreview } from './drop-preview.tsx';
import {
  CARD_GAP,
  GRID_PAD,
  measureGrid,
  rectToPixels,
  type GridMetrics,
  type PixelRect,
} from './grid-geometry.ts';
import { Minimap } from './minimap.tsx';
import { useNewCardMenu } from './new-card-menu.ts';
import { visibleScrollCardIds } from './visible-cards.ts';

const HALF = 2;
// 只有一张卡时它铺满这一屏，移动、缩放都没有意义
const MIN_CARDS_TO_EDIT = 2;
const REGION_ROLE = 'region';

/** 这张画布这一刻怎么摆：固定区多宽、滚动画布多长、放大的卡铺在哪。 */
interface CanvasLayout {
  readonly state: CanvasState;
  readonly metrics: GridMetrics;
  readonly zoneWidth: number;
  readonly columns: number;
  readonly scrollCards: readonly CardState[];
  readonly pinnedCards: readonly CardState[];
  /** 放大的卡铺满画布区；它还留在原来的区里，滚动画布里的卡要加上滚动位置。 */
  readonly maximizedPixels: { readonly scroll: PixelRect; readonly pinned: PixelRect };
}

function layoutOf(
  state: CanvasState,
  view: { metrics: GridMetrics; viewCol: number; areaSize: { width: number; height: number } },
): CanvasLayout {
  const { metrics, viewCol, areaSize } = view;
  const zoneCols = state.maximizedCardId === null ? zoneColumnCount(state.cards) : 0;
  const size = {
    width: areaSize.width - CARD_GAP * HALF,
    height: areaSize.height - CARD_GAP * HALF,
  };
  return {
    state,
    metrics,
    zoneWidth: zoneCols * metrics.colPx,
    columns: scrollCanvasColumnCount(scrollRectsOf(state.cards), {
      firstCol: viewCol,
      colCount: VISIBLE_COLS - zoneCols,
    }),
    scrollCards: state.cards.filter((card) => !card.isPinned),
    pinnedCards: state.cards.filter((card) => card.isPinned),
    maximizedPixels: {
      scroll: { left: viewCol * metrics.colPx + CARD_GAP, top: CARD_GAP, ...size },
      pinned: { left: CARD_GAP, top: CARD_GAP, ...size },
    },
  };
}

function placementOf(card: CardState, layout: CanvasLayout): CardPlacement {
  const { state } = layout;
  const isMaximized = state.maximizedCardId === card.id;
  const isSomethingMaximized = state.maximizedCardId !== null;
  const isEditable = !isSomethingMaximized && state.cards.length >= MIN_CARDS_TO_EDIT;
  const maximizedPixels = card.isPinned
    ? layout.maximizedPixels.pinned
    : layout.maximizedPixels.scroll;
  return {
    pixels: isMaximized ? maximizedPixels : rectToPixels(card.rect, layout.metrics),
    isMaximized,
    isHidden: isSomethingMaximized && !isMaximized,
    isMovable: isEditable && !card.isPinned,
    isResizable: isEditable,
  };
}

function startPan(event: PointerEvent<HTMLDivElement>, isMaximized: boolean): void {
  const isOnCard =
    event.target instanceof Element && event.target.closest('[data-card-id]') !== null;
  if (isOnCard || isMaximized) {
    return;
  }
  const viewport = event.currentTarget;
  const startLeft = viewport.scrollLeft;
  const startX = event.clientX;
  beginPointerDrag(event, {
    start: () => undefined,
    move: (moveEvent) => {
      viewport.scrollLeft = startLeft - (moveEvent.clientX - startX);
    },
    drop: () => undefined,
    cancel: () => {
      viewport.scrollLeft = startLeft;
    },
  });
}

function ScrollLayer(props: {
  readonly layout: CanvasLayout;
  readonly onScroll: () => void;
}): ReactNode {
  const { layout } = props;
  const { viewportRef } = useCanvasEnvironment();
  const isMaximized = layout.state.maximizedCardId !== null;
  return (
    <div
      ref={viewportRef}
      className={styles.viewport}
      data-canvas-viewport={layout.state.cards.length}
      style={{ left: layout.zoneWidth }}
      data-maximized={isMaximized}
      onScroll={props.onScroll}
      onPointerDown={(event) => startPan(event, isMaximized)}
    >
      <div
        className={styles.canvas}
        style={{ width: GRID_PAD * HALF + layout.columns * layout.metrics.colPx }}
      >
        {layout.scrollCards.map((card) => (
          <CardFrame key={card.id} card={card} placement={placementOf(card, layout)} />
        ))}
        <DropPreview isPinnedZone={false} />
      </div>
    </div>
  );
}

function PinnedLayer(props: { readonly layout: CanvasLayout }): ReactNode {
  const { layout } = props;
  const text = useText(messages);
  return (
    <>
      {layout.zoneWidth > 0 ? (
        <div className={styles.pinBand} style={{ width: layout.zoneWidth + GRID_PAD }} />
      ) : null}
      <div className={styles.pins} aria-label={text.pinnedArea}>
        {layout.pinnedCards.map((card) => (
          <CardFrame key={card.id} card={card} placement={placementOf(card, layout)} />
        ))}
        <DropPreview isPinnedZone />
      </div>
    </>
  );
}

function CanvasArea(props: {
  readonly className: string | undefined;
  readonly layout: CanvasLayout;
  readonly areaWidth: number;
  readonly onScroll: () => void;
}): ReactNode {
  const { layout } = props;
  const text = useText(messages);
  const openNewCardMenu = useNewCardMenu();
  const { viewportRef, areaRef } = useCanvasEnvironment();
  return (
    <div
      ref={areaRef}
      className={joinClassNames(styles.area, props.className)}
      role={REGION_ROLE}
      aria-label={text.canvasArea}
      onContextMenu={openNewCardMenu}
    >
      <ScrollLayer layout={layout} onScroll={props.onScroll} />
      <PinnedLayer layout={layout} />
      {layout.state.cards.length === 0 ? (
        <div className={styles.emptyHint}>{text.emptyCanvasHint}</div>
      ) : null}
      <Minimap
        cards={layout.scrollCards}
        columns={layout.columns}
        viewportRef={viewportRef}
        centerX={layout.zoneWidth + (props.areaWidth - layout.zoneWidth) / HALF}
      />
      <DragGhost />
    </div>
  );
}

/** 一张画布：16 行的网格向右无限延伸，左侧是固定区；卡片的位置、页签都来自画布模型。 */
export function CanvasView(props: {
  readonly canvasId: CanvasId;
  readonly canvas: CanvasHandle;
  readonly className?: string | undefined;
}): ReactNode {
  const { canvasId, canvas } = props;
  const { runtime } = useWorkbench();
  const state = useModelState(canvas);
  const areaRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const areaSize = useElementSize(areaRef);
  const metrics = useMemo(
    () => measureGrid(areaSize.width, areaSize.height),
    [areaSize.width, areaSize.height],
  );
  const reportError = useCallback(
    (message: string, error: unknown) => runtime.reportError(message, error),
    [runtime],
  );
  const { viewCol, currentViewCol, handleScroll } = useCanvasScroll({
    viewportRef,
    canvas,
    state,
    metrics,
    onError: reportError,
  });
  const isMaximized = state.maximizedCardId !== null;
  useWheelToHorizontal(viewportRef, isMaximized);
  useEscapeToRestore(canvas, isMaximized, reportError);
  const layout = layoutOf(state, { metrics, viewCol, areaSize });
  // 放大时视口不能滚，把它对齐到整列，放大的卡才正好铺满画布区
  useLayoutEffect(() => {
    if (isMaximized && viewportRef.current !== null) {
      viewportRef.current.scrollLeft = viewCol * metrics.colPx;
    }
  }, [isMaximized, viewCol, metrics]);
  useEffect(() => {
    const colCount = VISIBLE_COLS - layout.zoneWidth / metrics.colPx;
    runtime.setVisibleCards(
      canvasId,
      visibleScrollCardIds(state.cards, { firstCol: viewCol, colCount }),
    );
  }, [runtime, canvasId, state.cards, viewCol, layout.zoneWidth, metrics]);
  const environment = useMemo(
    () => ({ canvasId, canvas, metrics, viewportRef, areaRef, currentViewCol }),
    [canvasId, canvas, metrics, currentViewCol],
  );
  const dragStore = useMemo(() => createDragStore(), []);
  return (
    <CanvasEnvironmentContext value={environment}>
      <DragStoreContext value={dragStore}>
        <CanvasArea
          className={props.className}
          layout={layout}
          areaWidth={areaSize.width}
          onScroll={handleScroll}
        />
      </DragStoreContext>
    </CanvasEnvironmentContext>
  );
}
