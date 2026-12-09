import {
  cellSizeOf,
  stackedCardIds,
  type CanvasHandle,
  type CanvasState,
  type CardState,
} from '@openatelier/client-core';
import { formatMessage, type CanvasId, type CardId, type TabId } from '@openatelier/sdk';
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
import { isInsideCard } from '../drag/card-element.ts';
import { beginControlGesture, useControlHeldMarker } from '../drag/control-gesture.ts';
import {
  beginPointerDrag,
  MIDDLE_BUTTON,
  PRIMARY_BUTTON,
  type DragHandlers,
} from '../drag/pointer-drag.ts';
import { EdgeBeacons } from '../links/edge-beacons.tsx';
import { LinkLayer } from '../links/link-layer.tsx';
import { LinkPanelHost } from '../links/link-panel.tsx';
import { LinkStoreContext } from '../links/link-store.ts';
import { useCanvasLinks } from '../links/use-link-events.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useArrangeCards } from './arrange-cards.ts';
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
import { ZoomMenuButton } from './zoom-menu.tsx';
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
      ? { camera: environment.camera.get(), area: environment.areaSize }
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
  beginPointerDrag(event, handlers, event.button);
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
  const { areaRef, canvasId, camera } = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const focusCard = useUi((ui) => ui.focusCard);
  const situation = useWheelSituation(state);
  useCanvasWheel(areaRef, { camera, situation });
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

const PLAIN_BUTTON = 'button';

/** 状态栏上的小地图开关（需求 0191）：浮岛（0195）合进来以后挪进浮岛。 */
function MinimapToggle(): ReactNode {
  const text = useText(messages);
  const isShown = useUi((ui) => ui.isMinimapShown);
  const toggle = useUi((ui) => ui.toggleMinimap);
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.statusButton}
      aria-pressed={isShown}
      title={text.minimap}
      onClick={toggle}
    >
      {text.minimap}
    </button>
  );
}

/**
 * 状态栏（需求 0012、0186、0189、0194）：缩放比例和缩放菜单、一共几张卡、有叠着的时候几张叠着（点了解开，需求 0194）、
 * 小地图开关；靠右放，左边空着（需求 0024）。
 */
function CanvasStatusBar(props: {
  readonly className: string | undefined;
  readonly state: CanvasState;
}): ReactNode {
  const { state } = props;
  const text = useText(messages);
  const stacked = useMemo(() => stackedCardIds(state.cards).length, [state.cards]);
  const { arrange } = useArrangeCards();
  return (
    <footer className={joinClassNames(styles.status, props.className)} aria-label={text.statusBar}>
      <ZoomMenuButton />
      <span>{formatMessage(text.cardCount, { n: state.cards.length })}</span>
      {stacked > 0 ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.statusButton}
          title={text.unstackHint}
          data-stacked-count
          onClick={() => arrange('unstack')}
        >
          {formatMessage(text.stackedCount, { n: stacked })}
        </button>
      ) : null}
      <MinimapToggle />
    </footer>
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
  const zoomTier = useZoomTierStore(camera, areaRef);
  return useMemo(
    () => ({ canvasId, canvas, areaSize, cell: cellSizeOf(areaSize), areaRef, camera, zoomTier }),
    [canvasId, canvas, areaSize, areaRef, camera, zoomTier],
  );
}

/**
 * 一张画布（需求 0186）：一层无限的世界，卡片自由摆放、可以叠，镜头决定看哪一块、缩放多少。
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
          <CanvasStatusBar className={props.statusClassName} state={state} />
        </LinkStoreContext>
      </DragStoreContext>
    </CanvasEnvironmentContext>
  );
}
