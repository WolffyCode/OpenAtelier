import { type PixelRect, type WindowEdge, avoidContract } from '@openatelier/sdk';
import {
  cameraCenteredOn,
  cameraPlannedInView,
  canvasViewOf,
  minimapProjectionOf,
  minimapRectOf,
  screenViewOf,
  topCardAt,
  worldAtMinimap,
  type CanvasState,
  type CardState,
  type MinimapProjection,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import {
  beginPointerDrag,
  cardColorValue,
  playEdgePopover,
  popoverPlacement,
  type PopoverPresence,
  usePopoverPresence,
  useShrinkIntoEdge,
  useText,
  useAvoid,
  useIsCanvasCovered,
  overlaysContract,
} from '@openatelier/ui';
import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useCardActions, type CardActions } from '../card/card-actions.ts';
import { canvasMessages } from './canvas-messages.ts';
import { useCanvasUi } from './canvas-ui-store.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import styles from './minimap.module.css';
import { revealCard } from './reveal-card.ts';
import { useCanvasRuntime, type CanvasRuntime } from './canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';

// 小地图多大（设计第 3.6 节）
const MINIMAP_SIZE = { width: 212, height: 132 } as const;
// 没有卡片类型的卡（空白页签）、眼前那一块、选中的卡的描边用的令牌
const BLANK_COLOR = 'var(--oa-fg-xmuted)';
const VIEWPORT_COLOR = 'var(--oa-accent-bright)';
const FOCUSED_COLOR = 'var(--oa-fg)';
const LINE_WIDTH = 1.5;
const CANVAS_ROLE = 'img';

/** 小地图上用的颜色，都从主题令牌算出来。 */
interface MinimapPalette {
  readonly cards: ReadonlyMap<CardId, string>;
  readonly viewport: string;
  readonly focused: string;
}

/**
 * 每张卡涂什么色：卡片类型的颜色（页签 → 卡片类型 → 颜色令牌）。令牌写在样式表里，画布用不了 `var()`：借一个元素
 * 按它算出色值。卡片变了才算一次，不是每帧都算。
 */
function paletteOf(
  element: Element,
  cards: readonly CardState[],
  runtime: CanvasRuntime,
): MinimapPalette {
  const probe = document.createElement('span');
  element.parentElement?.append(probe);
  const resolve = (value: string): string => {
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  const colors = new Map<CardId, string>();
  for (const card of cards) {
    const tab = card.tabs.find((each) => each.id === card.activeTabId);
    const cardType =
      tab?.kind === 'content' ? runtime.cardTypes.findByComponent(tab.component) : undefined;
    const token = cardType === undefined ? BLANK_COLOR : cardColorValue(cardType.color);
    colors.set(card.id, resolve(token));
  }
  const palette = {
    cards: colors,
    viewport: resolve(VIEWPORT_COLOR),
    focused: resolve(FOCUSED_COLOR),
  };
  probe.remove();
  return palette;
}

/** 眼前这一块：画布的「一屏」，有红绿灯那块时不算它底下那一条（需求 0197）。 */
function viewportNow(environment: CanvasEnvironment): WorldRect {
  const view = screenViewOf(
    environment.camera.get(),
    environment.areaSize,
    environment.viewInsetTop,
  );
  return canvasViewOf(view.camera, view.area).viewport;
}

/** 此刻小地图怎么换算：所有卡加上眼前这一块。 */
function projectionNow(
  environment: CanvasEnvironment,
  cards: readonly CardState[],
): MinimapProjection {
  const viewport = viewportNow(environment);
  return minimapProjectionOf([...cards.map((card) => card.rect), viewport], MINIMAP_SIZE);
}

/** 小地图要画的：按层序排好的卡（卡片变了才排）、它们的颜色、选中的是哪张。 */
interface MinimapScene {
  readonly cardsByZ: readonly CardState[];
  readonly palette: MinimapPalette | undefined;
  readonly focusedCardId: CardId | null;
}

/** 画一帧：每张卡一块颜色（按层序），选中的描一圈，眼前这一块一个亮框。 */
function drawMinimap(
  context: CanvasRenderingContext2D,
  scene: MinimapScene,
  environment: CanvasEnvironment,
): void {
  const { cardsByZ: cards, palette, focusedCardId } = scene;
  if (palette === undefined) {
    return;
  }
  const projection = projectionNow(environment, cards);
  context.clearRect(0, 0, MINIMAP_SIZE.width, MINIMAP_SIZE.height);
  context.lineWidth = LINE_WIDTH;
  for (const card of cards) {
    const box = minimapRectOf(projection, card.rect);
    context.fillStyle = palette.cards.get(card.id) ?? palette.focused;
    context.fillRect(box.x, box.y, box.w, box.h);
    if (card.id === focusedCardId) {
      context.strokeStyle = palette.focused;
      context.strokeRect(box.x, box.y, box.w, box.h);
    }
  }
  const frame = minimapRectOf(projection, viewportNow(environment));
  context.strokeStyle = palette.viewport;
  context.strokeRect(frame.x, frame.y, frame.w, frame.h);
}

/**
 * 镜头一动就在下一帧重画（一帧最多画一次），不走 React。画布的尺寸只在挂上时设一次（设宽高会清空画布）；颜色和层序只在卡片变了时
 * 算一次；换选中的卡只让下一帧重画，不重算颜色。
 */
function useMinimapDrawing(
  canvasRef: { readonly current: HTMLCanvasElement | null },
  cards: readonly CardState[],
): void {
  const environment = useCanvasEnvironment();
  const runtime = useCanvasRuntime();
  const focusedCardId = useCanvasUi((ui) => ui.focusedCardId);
  const sceneRef = useRef<MinimapScene>({ cardsByZ: [], palette: undefined, focusedCardId });
  const requestDrawRef = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    const element = canvasRef.current;
    const context = element?.getContext('2d') ?? null;
    if (element === null || context === null) {
      return undefined;
    }
    const ratio = window.devicePixelRatio;
    element.width = MINIMAP_SIZE.width * ratio;
    element.height = MINIMAP_SIZE.height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    let frame = 0;
    const draw = (): void => {
      frame = 0;
      drawMinimap(context, sceneRef.current, environment);
    };
    requestDrawRef.current = () => {
      frame ||= requestAnimationFrame(draw);
    };
    draw();
    const unsubscribe = environment.camera.subscribe(() => requestDrawRef.current());
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      requestDrawRef.current = () => undefined;
    };
  }, [canvasRef, environment]);
  useLayoutEffect(() => {
    const element = canvasRef.current;
    if (element === null) {
      return;
    }
    sceneRef.current = {
      ...sceneRef.current,
      cardsByZ: cards.toSorted((first, second) => first.z - second.z),
      palette: paletteOf(element, cards, runtime),
    };
    requestDrawRef.current();
  }, [canvasRef, cards, runtime]);
  useLayoutEffect(() => {
    sceneRef.current = { ...sceneRef.current, focusedCardId };
    requestDrawRef.current();
  }, [focusedCardId]);
}

/** 让眼前这一块（「一屏」，需求 0197）的中心对着世界里的 `point`，缩放不变。 */
function centerCameraOn(environment: CanvasEnvironment, point: WorldPoint): void {
  const { camera, areaSize, viewInsetTop } = environment;
  const centered = cameraPlannedInView(
    { camera: camera.get(), area: areaSize, insetTop: viewInsetTop },
    (view) => cameraCenteredOn(view.camera, point, view.area),
  );
  if (centered !== undefined) {
    camera.set(centered);
  }
}

/**
 * 按小地图（需求 0191）：点一张卡飞过去、选中它；点空处把眼前这一块挪过去；按住拖就跟着挪镜头。
 * 按下时定好换算，拖的过程中不再随镜头变，不然越拖越偏。
 */
function startMinimapGesture(
  event: PointerEvent<HTMLCanvasElement>,
  scene: {
    readonly environment: CanvasEnvironment;
    readonly cards: readonly CardState[];
    readonly actions: CardActions;
  },
): void {
  const { environment, cards, actions } = scene;
  const bounds = event.currentTarget.getBoundingClientRect();
  const projection = projectionNow(environment, cards);
  const worldOf = (pointer: { clientX: number; clientY: number }): WorldPoint =>
    worldAtMinimap(projection, {
      x: pointer.clientX - bounds.left,
      y: pointer.clientY - bounds.top,
    });
  // 小地图在画布区里：不让画布区当成按在空白处开始平移
  event.stopPropagation();
  beginPointerDrag(event, {
    start: (moveEvent) => centerCameraOn(environment, worldOf(moveEvent)),
    move: (moveEvent) => centerCameraOn(environment, worldOf(moveEvent)),
    drop: () => undefined,
    cancel: () => undefined,
    click: (upEvent) => {
      const point = worldOf(upEvent);
      const card = topCardAt(cards, point);
      if (card === undefined) {
        centerCameraOn(environment, point);
        return;
      }
      actions.select(card.id);
      revealCard(environment, card);
    },
  });
}

// 浮岛的框还没量出来（刚打开的第一帧）：先不露面
const NOT_PLACED_YET: CSSProperties = { visibility: 'hidden' };

/** 小地图摆在哪：浮岛朝画布里那一侧，跟从浮岛弹出的菜单同一个摆法（`popoverPlacement`），对着整条浮岛。 */
function minimapStyleOf(barBox: PixelRect | null, edge: WindowEdge): CSSProperties {
  if (barBox === null) {
    return NOT_PLACED_YET;
  }
  const { x, y } = popoverPlacement({
    edge,
    bar: barBox,
    anchor: barBox,
    popup: MINIMAP_SIZE,
    screen: { width: window.innerWidth, height: window.innerHeight },
  });
  return { left: x, top: y };
}

/**
 * 小地图跟着浮岛（需求 0191、0196）：浮岛挪了、窗口变了，按浮岛此刻的框重摆；出来时从浮岛那一侧长出来，关开关时缩回去。
 * 它一直开着，不像菜单那样只在打开时摆一次（`usePlacedPopover`），所以位置每次都按浮层此刻的框算。
 */
function useMinimapPlacement(
  canvasRef: { readonly current: HTMLCanvasElement | null },
  presence: PopoverPresence,
): CSSProperties {
  const avoid = useShellService(avoidContract);
  const barBox = useAvoid(avoid, (area) => area.box);
  const edge = useAvoid(avoid, (area) => area.edge);
  useLayoutEffect(() => {
    const element = canvasRef.current;
    if (element !== null) {
      playEdgePopover(element, edge, true);
    }
  }, [canvasRef, edge]);
  useShrinkIntoEdge(canvasRef, {
    edge,
    isClosing: presence.isClosing,
    onExited: presence.onExited,
  });
  return minimapStyleOf(barBox, edge);
}

function MinimapView(props: {
  readonly cards: readonly CardState[];
  readonly presence: PopoverPresence;
}): ReactNode {
  const text = useText(canvasMessages);
  const environment = useCanvasEnvironment();
  const actions = useCardActions();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useMinimapDrawing(canvasRef, props.cards);
  const style = useMinimapPlacement(canvasRef, props.presence);
  return (
    <canvas
      ref={canvasRef}
      className={styles.minimap}
      style={style}
      role={CANVAS_ROLE}
      aria-label={text.minimap}
      data-minimap
      onPointerDown={(event) => {
        startMinimapGesture(event, { environment, cards: props.cards, actions });
      }}
    />
  );
}

/**
 * 小地图（需求 0191，设计第 3.6 节）：从浮岛朝画布里那一侧长出来，按卡片类型的颜色画每张卡，选中的描一圈，眼前这一块是亮框。
 * 开着、画布上有卡、没有放大的卡时才画；关开关时缩回浮岛；⌘\ 把浮岛收成圆点时、设置面板盖着画布时一起藏起来（设计第 10.5 节）。
 */
export function Minimap(props: { readonly state: CanvasState }): ReactNode {
  const isShown = useCanvasUi((ui) => ui.isMinimapShown);
  const avoid = useShellService(avoidContract);
  const isHiddenWithIsland = useAvoid(avoid, (area) => area.isHidden);
  const isCovered = useIsCanvasCovered(useShellService(overlaysContract));
  const presence = usePopoverPresence(isShown);
  const { cards, maximizedCardId } = props.state;
  const isHidden =
    isHiddenWithIsland || isCovered || cards.length === 0 || maximizedCardId !== null;
  if (!presence.isMounted || isHidden) {
    return null;
  }
  return <MinimapView key={presence.generation} cards={cards} presence={presence} />;
}
