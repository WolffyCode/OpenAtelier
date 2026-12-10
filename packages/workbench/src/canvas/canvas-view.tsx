import {
  cellSizeOf,
  viewAreaOf,
  type CanvasHandle,
  type CanvasState,
  type CardState,
} from '@openatelier/client-core';
import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import { joinClassNames, useModelState, useText } from '@openatelier/ui';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { CardFrame, type CardLayout } from '../card/card-frame.tsx';
import { maximizedBoxOf } from '../card/maximize-motion.ts';
import { isInsideCard } from '../drag/card-element.ts';
import { beginControlGesture, useControlHeldMarker } from '../drag/control-gesture.ts';
import {
  beginPointerDrag,
  MIDDLE_BUTTON,
  PRIMARY_BUTTON,
  type DragHandlers,
} from '../drag/pointer-drag.ts';
import { CanvasIslandControls } from '../island/canvas-island-controls.tsx';
import { islandBandInsets } from '../island/island-geometry.ts';
import { EdgeBeacons } from '../links/edge-beacons.tsx';
import { clearOfTrafficBand } from '../window-chrome/traffic-chip.ts';
import { useTrafficBandTop } from '../window-chrome/window-controls.ts';
import { LinkLayer } from '../links/link-layer.tsx';
import { LinkPanelHost } from '../links/link-panel.tsx';
import { LinkStoreContext } from '../links/link-store.ts';
import { useCanvasLinks } from '../links/use-link-events.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { createCameraStore, type CameraStore } from './camera-store.ts';
import {
  CanvasEnvironmentContext,
  useCanvasEnvironment,
  type CanvasEnvironment,
} from './canvas-environment.ts';
import {
  useCameraPersistence,
  useDrawnCards,
  useElementSize,
  restoreMaximized,
  useEscapeToRestore,
  useWorldTransform,
} from './canvas-hooks.ts';
import { CanvasShortcuts } from './canvas-shortcuts.tsx';
import styles from './canvas.module.css';
import { useCanvasWheel, type WheelSituation } from './canvas-wheel.ts';
import { createDragStore, DragStoreContext, useDrag } from './drag-store.ts';
import { CardFinder } from './card-finder.tsx';
import { Minimap } from './minimap.tsx';
import { DragGhost, NewCardPreview } from './drop-preview.tsx';
import { GridDots } from './grid-dots.tsx';
import { useNewCardMenu } from './new-card-menu.ts';
import { useZoomTierStore } from './zoom-tier.ts';

const REGION_ROLE = 'region';
const ALERT_ROLE = 'alert';

function layoutOf(
  card: CardState,
  state: CanvasState,
  environment: CanvasEnvironment,
): Omit<CardLayout, 'isParked' | 'isSliding'> {
  const isMaximized = state.maximizedCardId === card.id;
  const isSomethingMaximized = state.maximizedCardId !== null;
  return {
    rect: card.rect,
    z: card.z,
    cell: environment.cell,
    isMaximized,
    isHidden: isSomethingMaximized && !isMaximized,
    isMovable: !isSomethingMaximized,
    isResizable: !isSomethingMaximized,
    // 放大着的时候不能平移缩放，镜头不会变，画的时候读一次就够
    maximized: isMaximized
      ? { camera: environment.camera.get(), box: environment.maximizedBox }
      : undefined,
  };
}

function findCardOfTab(cards: readonly CardState[], tabId: TabId | null): CardState | undefined {
  if (tabId === null) {
    return undefined;
  }
  return cards.find((card) => card.tabs.some((tab) => tab.id === tabId));
}

/** 不管在不在眼前都要画的卡：放大的、正被拖着的、正被拖出页签的、选中的。 */
function useKeptCardIds(state: CanvasState): ReadonlySet<CardId> {
  const liftedCardId = useDrag((drag) => drag.liftedCardId);
  const liftedTabId = useDrag((drag) => drag.liftedTabId);
  const focusedCardId = useUi((ui) => ui.focusedCardId);
  const tabSourceId = findCardOfTab(state.cards, liftedTabId)?.id ?? null;
  const { maximizedCardId } = state;
  return useMemo(() => {
    const ids = [maximizedCardId, liftedCardId, tabSourceId, focusedCardId];
    return new Set(ids.filter((id): id is CardId => id !== null));
  }, [maximizedCardId, liftedCardId, tabSourceId, focusedCardId]);
}

/**
 * 世界层：卡片按世界坐标摆在里面，整层跟着镜头平移缩放（需求 0186）。只挂眼前的卡，离开的先藏着（0023 的二维版，0193）；
 * 镜头怎么写到 transform 上见 {@link useWorldTransform}。
 */
function WorldLayer(props: { readonly state: CanvasState }): ReactNode {
  const { state } = props;
  const { runtime } = useWorkbench();
  const environment = useCanvasEnvironment();
  const worldRef = useRef<HTMLDivElement>(null);
  useWorldTransform(worldRef, environment.camera);
  const kept = useKeptCardIds(state);
  const slidingCardIds = useUi((ui) => ui.slidingCardIds);
  const drawn = useDrawnCards({
    runtime,
    canvasId: environment.canvasId,
    cards: state.cards,
    camera: environment.camera,
    areaSize: environment.areaSize,
    viewInsetTop: environment.viewInsetTop,
    kept,
  });
  return (
    <div ref={worldRef} className={styles.world} data-canvas-world>
      {state.cards
        .filter((card) => drawn.shown.has(card.id) || drawn.parked.has(card.id))
        .map((card) => (
          <CardFrame
            key={card.id}
            card={card}
            layout={{
              ...layoutOf(card, state, environment),
              isParked: drawn.parked.has(card.id),
              isSliding: slidingCardIds.has(card.id),
            }}
          />
        ))}
      <NewCardPreview />
    </div>
  );
}

/**
 * 按住拖平移画布（需求 0186）：左键在空白处、中键在哪都行；只改镜头，不走 React。左键拖空白处同时取消选中，
 * ⌃ 拖空白处只挪视野、不改选中，⌃ 点一下不拖是画布的右键菜单（需求 0188）。Esc 回到拖之前的镜头。
 */
function startPan(
  event: PointerEvent<HTMLDivElement>,
  pan: { readonly camera: CameraStore; readonly clearSelection: () => void },
): void {
  const isMiddle = event.button === MIDDLE_BUTTON;
  const isOnBlank = event.button === PRIMARY_BUTTON && !isInsideCard(event.target);
  if (!isMiddle && !isOnBlank) {
    return;
  }
  const isControl = isOnBlank && event.ctrlKey;
  if (isOnBlank && !isControl) {
    pan.clearSelection();
  }
  const area = event.currentTarget;
  const from = pan.camera.get();
  const start = { x: event.clientX, y: event.clientY };
  const stopPanning = (): void => {
    Reflect.deleteProperty(area.dataset, 'panning');
  };
  const handlers: DragHandlers = {
    start: () => {
      area.dataset.panning = 'true';
    },
    move: (moveEvent) => {
      pan.camera.set({
        ...from,
        x: from.x - (moveEvent.clientX - start.x) / from.zoom,
        y: from.y - (moveEvent.clientY - start.y) / from.zoom,
      });
    },
    drop: stopPanning,
    cancel: () => {
      stopPanning();
      pan.camera.set(from);
    },
  };
  if (isControl) {
    beginControlGesture(event, handlers);
    return;
  }
  beginPointerDrag(event, handlers, { button: event.button });
}

/** 滚轮判断归谁要的：放大着没有、选中的是哪张。用函数读最新的，滚轮的监听不用跟着重挂。 */
function useWheelSituation(state: CanvasState): () => WheelSituation {
  const focusedCardId = useUi((ui) => ui.focusedCardId);
  const isMaximized = state.maximizedCardId !== null;
  const situationRef = useRef<WheelSituation>({ isMaximized, selectedCardId: focusedCardId });
  useLayoutEffect(() => {
    situationRef.current = { isMaximized, selectedCardId: focusedCardId };
  }, [isMaximized, focusedCardId]);
  return useCallback(() => situationRef.current, []);
}

function CanvasArea(props: {
  readonly className: string | undefined;
  readonly state: CanvasState;
}): ReactNode {
  const { state } = props;
  const text = useText(messages);
  const openNewCardMenu = useNewCardMenu();
  const { areaRef, canvasId, camera, canvas } = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const focusCard = useUi((ui) => ui.focusCard);
  const situation = useWheelSituation(state);
  const restoreMaximizedCard = useCallback(
    () => restoreMaximized(canvas, (message, error) => runtime.reportError(message, error)),
    [canvas, runtime],
  );
  useCanvasWheel(areaRef, { camera, situation, restoreMaximized: restoreMaximizedCard });
  useControlHeldMarker(areaRef);
  // 读不出来的画布显示为空白，说一声原数据另外留了一份；空画布的提示就不用再说了
  const isUnreadable = runtime.isCanvasUnreadable(canvasId);
  const isEmpty = state.cards.length === 0;
  const isMaximized = state.maximizedCardId !== null;
  return (
    <div
      ref={areaRef}
      className={joinClassNames(styles.area, props.className)}
      role={REGION_ROLE}
      aria-label={text.canvasArea}
      data-canvas-area={state.cards.length}
      data-maximized={isMaximized}
      onContextMenu={openNewCardMenu}
      onPointerDown={(event) => {
        if (!isMaximized) {
          startPan(event, { camera, clearSelection: () => focusCard(null) });
        }
      }}
    >
      <GridDots />
      <WorldLayer state={state} />
      {/* 拖卡、改大小时的对齐参考线：拖动中由 drag/snap-guides.ts 直接往里画（需求 0192） */}
      <svg className={styles.snapGuides} aria-hidden data-snap-guides />
      <LinkLayer state={state} />
      <EdgeBeacons state={state} />
      <LinkPanelHost state={state} />
      {isUnreadable ? (
        <div className={styles.unreadableHint} role={ALERT_ROLE}>
          {text.canvasUnreadable}
        </div>
      ) : null}
      {isEmpty && !isUnreadable ? (
        <div className={styles.emptyHint}>{text.emptyCanvasHint}</div>
      ) : null}
      <CardFinder state={state} />
      <Minimap state={state} />
      <DragGhost />
      <CanvasShortcuts />
    </div>
  );
}

function useCanvasEnvironmentValue(
  canvasId: CanvasId,
  canvas: CanvasHandle,
  areaRef: RefObject<HTMLDivElement | null>,
): CanvasEnvironment {
  const areaSize = useElementSize(areaRef);
  // 一张画布一份镜头，从模型里记的那个开始；切画布时整个画布视图换掉，镜头跟着换
  const [camera] = useState(() => createCameraStore(canvas.getState().camera));
  const islandEdge = useUi((ui) => ui.islandPlacement.edge);
  const isIslandCollapsed = useUi((ui) => ui.isIslandCollapsed);
  const viewInsetTop = useTrafficBandTop();
  const zoomTier = useZoomTierStore(camera, areaRef);
  return useMemo(() => {
    const insets = clearOfTrafficBand(
      islandBandInsets(islandEdge, isIslandCollapsed),
      viewInsetTop,
    );
    return {
      canvasId,
      canvas,
      areaSize,
      cell: cellSizeOf(viewAreaOf(areaSize, viewInsetTop)),
      areaRef,
      camera,
      maximizedBox: maximizedBoxOf(areaSize, insets),
      zoomTier,
      viewInsetTop,
    };
  }, [
    canvasId,
    canvas,
    areaSize,
    areaRef,
    camera,
    islandEdge,
    isIslandCollapsed,
    zoomTier,
    viewInsetTop,
  ]);
}

/**
 * 一张画布（需求 0186）：一层无限的世界，卡片自由摆放、可以叠，镜头决定看哪一块、缩放多少。
 * 画布区带上外壳给的 class；卡数、缩放比例这些画进浮岛（需求 0195）。
 */
export function CanvasView(props: {
  readonly canvasId: CanvasId;
  readonly canvas: CanvasHandle;
  readonly areaClassName?: string | undefined;
}): ReactNode {
  const { canvasId, canvas } = props;
  const { runtime } = useWorkbench();
  const state = useModelState(canvas);
  const areaRef = useRef<HTMLDivElement>(null);
  const environment = useCanvasEnvironmentValue(canvasId, canvas, areaRef);
  const reportError = useCallback(
    (message: string, error: unknown) => runtime.reportError(message, error),
    [runtime],
  );
  useCameraPersistence(canvas, environment.camera, reportError);
  useEscapeToRestore(canvas, state.maximizedCardId !== null, reportError);
  const dragStore = useMemo(() => createDragStore(), []);
  const linkStore = useCanvasLinks({ runtime, canvasId, environment });
  return (
    <CanvasEnvironmentContext value={environment}>
      <DragStoreContext value={dragStore}>
        <LinkStoreContext value={linkStore}>
          <CanvasArea className={props.areaClassName} state={state} />
          <CanvasIslandControls state={state} />
        </LinkStoreContext>
      </DragStoreContext>
    </CanvasEnvironmentContext>
  );
}
