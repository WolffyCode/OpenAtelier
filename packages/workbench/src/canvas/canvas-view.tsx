import {
  rectsOfStatus,
  scrollCanvasColumnCount,
  scrollViewOf,
  VISIBLE_COLS,
  type CanvasHandle,
  type CanvasState,
  type CardState,
} from '@openatelier/client-core';
import { formatMessage, GRID_ROWS, type CanvasId, type CardId, type TabId } from '@openatelier/sdk';
import { joinClassNames, useModelState, useText } from '@openatelier/ui';
import { useCallback, useEffect, useMemo, useRef, type PointerEvent, type ReactNode } from 'react';
import { CardFrame, type CardLayout } from '../card/card-frame.tsx';
import { tabColorOf } from '../card/tab-display.ts';
import { isInsideCard } from '../drag/card-element.ts';
import { beginPointerDrag } from '../drag/pointer-drag.ts';
import { LinkLayer } from '../links/link-layer.tsx';
import { LinkPanelHost } from '../links/link-panel.tsx';
import { LinkStoreContext } from '../links/link-store.ts';
import { useCanvasLinks } from '../links/use-link-events.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import {
  cardLayers,
  type CanvasViewport,
  type CardLayers,
  type FloatCard,
  type GridCard,
  type GridStatus,
} from './card-layers.ts';
import { CanvasEnvironmentContext, useCanvasEnvironment } from './canvas-environment.ts';
import { CanvasShortcuts } from './canvas-shortcuts.tsx';
import {
  useCanvasScroll,
  useElementSize,
  useEscapeToRestore,
  useScrollAlignedWhileMaximized,
  useWheelToHorizontal,
} from './canvas-hooks.ts';
import styles from './canvas.module.css';
import { createDragStore, DragStoreContext, useDrag } from './drag-store.ts';
import { LayerTransitions } from './layer-transitions.ts';
import { DragGhost, DropPreview, MergeBadge } from './drop-preview.tsx';
import { GridDots } from './grid-dots.tsx';
import {
  GRID_PAD,
  measureGrid,
  pixelsOfBox,
  rectNearPixels,
  rectToPixels,
  type AreaSize,
  type GridMetrics,
  type PixelRect,
} from './grid-geometry.ts';
import { Minimap } from './minimap.tsx';
import { SeamAnchors } from './seam-anchors.tsx';
import { useNewCardMenu } from './new-card-menu.ts';
import { scrollCardsToDraw, visibleScrollCardIds } from './visible-cards.ts';

const HALF = 2;
const REGION_ROLE = 'region';
const ALERT_ROLE = 'alert';
const NORMAL_LAYER: GridStatus = 'normal';
const PINNED_LAYER: GridStatus = 'pinned';

/** 这张画布这一刻怎么摆：三层卡片各有哪些、滚动画布多长、放大的卡铺在哪。 */
interface CanvasLayout {
  readonly state: CanvasState;
  readonly metrics: GridMetrics;
  readonly areaSize: AreaSize;
  readonly columns: number;
  /** 滚动画布看到的第一列。 */
  readonly viewCol: number;
  readonly layers: CardLayers;
  /**
   * 放大的卡铺满画布区，跟画布区合成一个框（需求 0013）；普通卡那一层跟着滚动，所以它那份要加上滚动位置。
   */
  readonly maximizedPixels: { readonly scroll: PixelRect; readonly area: PixelRect };
}

function layoutOf(state: CanvasState, viewport: CanvasViewport): CanvasLayout {
  const { metrics, viewCol, areaSize } = viewport;
  const size = { width: areaSize.width, height: areaSize.height };
  return {
    state,
    metrics,
    areaSize,
    columns: scrollCanvasColumnCount(rectsOfStatus(state.cards, 'normal'), scrollViewOf(viewCol)),
    viewCol,
    layers: cardLayers(state.cards),
    maximizedPixels: {
      scroll: { left: viewCol * metrics.colPx, top: 0, ...size },
      area: { left: 0, top: 0, ...size },
    },
  };
}

function layoutFlagsOf(
  card: CardState,
  layout: CanvasLayout,
): Omit<CardLayout, 'pixels' | 'cols' | 'rows'> {
  const isMaximized = layout.state.maximizedCardId === card.id;
  const isSomethingMaximized = layout.state.maximizedCardId !== null;
  return {
    isMaximized,
    isHidden: isSomethingMaximized && !isMaximized,
    isMovable: !isSomethingMaximized,
    isResizable: !isSomethingMaximized,
  };
}

function gridCardLayoutOf(card: GridCard, layout: CanvasLayout): CardLayout {
  const flags = layoutFlagsOf(card, layout);
  const maximized =
    card.status === 'normal' ? layout.maximizedPixels.scroll : layout.maximizedPixels.area;
  return {
    ...flags,
    pixels: flags.isMaximized ? maximized : rectToPixels(card.rect, layout.metrics),
    cols: card.rect.w,
    rows: card.rect.h,
  };
}

function floatCardLayoutOf(card: FloatCard, layout: CanvasLayout): CardLayout {
  const flags = layoutFlagsOf(card, layout);
  const pixels = pixelsOfBox(card.box, layout.areaSize);
  const span = rectNearPixels(pixels, layout.metrics);
  return {
    ...flags,
    pixels: flags.isMaximized ? layout.maximizedPixels.area : pixels,
    cols: span.w,
    rows: span.h,
  };
}

/** 普通卡那一层滚动画布的宽：左右各半个卡片间距，加上所有列。 */
function scrollCanvasWidth(layout: CanvasLayout): number {
  return GRID_PAD * HALF + layout.columns * layout.metrics.colPx;
}

/** 放大的卡在不在这一层：在的话整层抬到最上面，它才盖得住别的层。 */
function hasMaximizedCard(cards: readonly CardState[], state: CanvasState): boolean {
  return state.maximizedCardId !== null && cards.some((card) => card.id === state.maximizedCardId);
}

function startPan(event: PointerEvent<HTMLDivElement>, isMaximized: boolean): void {
  if (isInsideCard(event.target) || isMaximized) {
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

/** 不管在不在眼前都要画的普通卡：放大的、正被拖着的、正被拖出页签的。 */
function keptCardIdsOf(
  state: CanvasState,
  drag: { readonly liftedCardId: CardId | null; readonly liftedTabId: TabId | null },
): ReadonlySet<CardId> {
  const kept = new Set<CardId>();
  const tabSource = state.cards.find((card) =>
    card.tabs.some((tab) => tab.id === drag.liftedTabId),
  );
  for (const cardId of [state.maximizedCardId, drag.liftedCardId, tabSource?.id ?? null]) {
    if (cardId !== null) {
      kept.add(cardId);
    }
  }
  return kept;
}

/** 普通卡那一层里要画的卡：只画眼前这一屏左右的（需求 0023）。 */
function useDrawnScrollCards(layout: CanvasLayout): GridCard[] {
  const pushedRects = useDrag((state) => state.pushedRects);
  const liftedCardId = useDrag((state) => state.liftedCardId);
  const liftedTabId = useDrag((state) => state.liftedTabId);
  const kept = keptCardIdsOf(layout.state, { liftedCardId, liftedTabId });
  return scrollCardsToDraw(layout.layers.normal, scrollViewOf(layout.viewCol), {
    pushedRects,
    kept,
  });
}

/** 普通卡那一层：跟着横向滚动，背景是拖动时浮现的网格点。 */
function ScrollLayer(props: {
  readonly layout: CanvasLayout;
  readonly onScroll: () => void;
}): ReactNode {
  const { layout } = props;
  const { viewportRef } = useCanvasEnvironment();
  const isMaximized = layout.state.maximizedCardId !== null;
  const drawnCards = useDrawnScrollCards(layout);
  return (
    <div
      ref={viewportRef}
      className={styles.viewport}
      data-canvas-viewport={layout.state.cards.length}
      data-maximized={isMaximized}
      data-raised={hasMaximizedCard(layout.layers.normal, layout.state)}
      onScroll={props.onScroll}
      onPointerDown={(event) => startPan(event, isMaximized)}
    >
      <div className={styles.canvas} style={{ width: scrollCanvasWidth(layout) }}>
        <GridDots />
        {drawnCards.map((card) => (
          <CardFrame key={card.id} card={card} layout={gridCardLayoutOf(card, layout)} />
        ))}
        <DropPreview layer={NORMAL_LAYER} />
        <SeamAnchors />
      </div>
    </div>
  );
}

/** 固定卡那一层：铺满画布区、不随滚动移动，卡的 rect 就是屏幕坐标。 */
function PinnedLayer(props: { readonly layout: CanvasLayout }): ReactNode {
  const { layout } = props;
  const text = useText(messages);
  return (
    <div
      className={styles.pins}
      aria-label={text.pinnedArea}
      data-raised={hasMaximizedCard(layout.layers.pinned, layout.state)}
    >
      {layout.layers.pinned.map((card) => (
        <CardFrame key={card.id} card={card} layout={gridCardLayoutOf(card, layout)} />
      ))}
      <DropPreview layer={PINNED_LAYER} />
    </div>
  );
}

/** 悬浮卡那一层：浮在最上面，位置按它在画布区里占的比例换算成像素。 */
function FloatingLayer(props: { readonly layout: CanvasLayout }): ReactNode {
  const { layout } = props;
  const text = useText(messages);
  return (
    <div
      className={styles.floats}
      aria-label={text.floatingArea}
      data-raised={hasMaximizedCard(layout.layers.floating, layout.state)}
    >
      {layout.layers.floating.map((card) => (
        <CardFrame key={card.id} card={card} layout={floatCardLayoutOf(card, layout)} />
      ))}
    </div>
  );
}

function CanvasArea(props: {
  readonly className: string | undefined;
  readonly layout: CanvasLayout;
  readonly onScroll: () => void;
}): ReactNode {
  const { layout } = props;
  const text = useText(messages);
  const openNewCardMenu = useNewCardMenu();
  const { areaRef, canvasId } = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  // 读不出来的画布显示为空白，说一声原数据另外留了一份；空画布的提示就不用再说了
  const isUnreadable = runtime.isCanvasUnreadable(canvasId);
  const isEmpty = layout.state.cards.length === 0;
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
      <FloatingLayer layout={layout} />
      <LinkLayer state={layout.state} />
      <LinkPanelHost state={layout.state} />
      {isUnreadable ? (
        <div className={styles.unreadableHint} role={ALERT_ROLE}>
          {text.canvasUnreadable}
        </div>
      ) : null}
      {isEmpty && !isUnreadable ? (
        <div className={styles.emptyHint}>{text.emptyCanvasHint}</div>
      ) : null}
      <DragGhost />
      <MergeBadge />
      <CanvasShortcuts />
    </div>
  );
}

/** 状态栏：依次是缩略图、这一屏是第几列到第几列、画布上一共几张卡（需求 0012），靠右放，左边空着（需求 0024）。 */
function CanvasStatusBar(props: {
  readonly className: string | undefined;
  readonly layout: CanvasLayout;
  readonly viewCol: number;
}): ReactNode {
  const { layout, viewCol } = props;
  const text = useText(messages);
  const { viewportRef } = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const focusedCardId = useUi((state) => state.focusedCardId);
  const colorOf = (card: CardState): string => {
    const activeTab = card.tabs.find((tab) => tab.id === card.activeTabId);
    return activeTab === undefined ? 'transparent' : tabColorOf(runtime, activeTab);
  };
  const blocks = layout.layers.normal.map((card) => ({
    key: card.id,
    color: colorOf(card),
    isFocused: card.id === focusedCardId,
    left: card.rect.col / layout.columns,
    width: card.rect.w / layout.columns,
    top: card.rect.row / GRID_ROWS,
    height: card.rect.h / GRID_ROWS,
  }));
  const columnRange = formatMessage(text.columnRange, {
    first: viewCol + 1,
    last: viewCol + VISIBLE_COLS,
  });
  return (
    <footer className={joinClassNames(styles.status, props.className)} aria-label={text.statusBar}>
      <Minimap
        label={text.minimap}
        blocks={blocks}
        contentWidth={Math.max(scrollCanvasWidth(layout), layout.areaSize.width)}
        viewWidth={layout.areaSize.width}
        viewportRef={viewportRef}
      />
      <span className={styles.columnRange}>{columnRange}</span>
      <span>{formatMessage(text.cardCount, { n: layout.state.cards.length })}</span>
    </footer>
  );
}

// 告诉运行时这张画布的视口：看到的第一列（按规则新开的卡先找这一屏）、露在视口里的卡（暂停、恢复页签的模型）
function useViewportReport(
  canvasId: CanvasId,
  viewport: { readonly cards: readonly CardState[]; readonly viewCol: number },
): void {
  const { runtime } = useWorkbench();
  const { cards, viewCol } = viewport;
  useEffect(() => {
    runtime.setViewColumn(canvasId, viewCol);
    runtime.setVisibleCards(
      canvasId,
      visibleScrollCardIds(cards, { firstCol: viewCol, colCount: VISIBLE_COLS }),
    );
  }, [runtime, canvasId, cards, viewCol]);
}

/**
 * 一张画布：16 行的网格向右无限延伸；卡片分普通、固定、悬浮三层，位置和页签都来自画布模型。
 * 画布区和状态栏是外壳网格里的两格，各自带上外壳给的 class。
 */
export function CanvasView(props: {
  readonly canvasId: CanvasId;
  readonly canvas: CanvasHandle;
  readonly areaClassName?: string | undefined;
  readonly statusClassName?: string | undefined;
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
  useWheelToHorizontal(areaRef, viewportRef, isMaximized);
  useEscapeToRestore(canvas, isMaximized, reportError);
  const layout = layoutOf(state, { metrics, viewCol, areaSize });
  useScrollAlignedWhileMaximized(viewportRef, { isMaximized, viewCol, metrics });
  useViewportReport(canvasId, { cards: state.cards, viewCol });
  const layerTransitions = useMemo(() => new LayerTransitions(), []);
  const environment = useMemo(
    () => ({
      canvasId,
      canvas,
      metrics,
      areaSize,
      viewportRef,
      areaRef,
      currentViewCol,
      layerTransitions,
    }),
    [canvasId, canvas, metrics, areaSize, currentViewCol, layerTransitions],
  );
  const dragStore = useMemo(() => createDragStore(), []);
  const linkStore = useCanvasLinks({ runtime, canvasId, environment });
  return (
    <CanvasEnvironmentContext value={environment}>
      <DragStoreContext value={dragStore}>
        <LinkStoreContext value={linkStore}>
          <CanvasArea className={props.areaClassName} layout={layout} onScroll={handleScroll} />
          <CanvasStatusBar className={props.statusClassName} layout={layout} viewCol={viewCol} />
        </LinkStoreContext>
      </DragStoreContext>
    </CanvasEnvironmentContext>
  );
}
