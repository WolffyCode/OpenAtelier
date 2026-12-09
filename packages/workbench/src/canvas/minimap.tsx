import {
  canvasViewOf,
  minimapProjectionOf,
  minimapRectOf,
  worldAtMinimap,
  type CanvasState,
  type CardState,
  type MinimapProjection,
  type WorldPoint,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { cardColorValue, useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { useCardActions, type CardActions } from '../card/card-actions.ts';
import { beginPointerDrag } from '../drag/pointer-drag.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from './canvas-environment.ts';
import styles from './minimap.module.css';
import { revealCard } from './reveal-card.ts';

// 小地图多大（设计第 3.6 节）
const MINIMAP_SIZE = { width: 212, height: 132 } as const;
// 没有卡片类型的卡（空白页签）、眼前那一块、选中的卡的描边用的令牌
const BLANK_COLOR = 'var(--oa-fg-xmuted)';
const VIEWPORT_COLOR = 'var(--oa-accent-bright)';
const FOCUSED_COLOR = 'var(--oa-fg)';
const LINE_WIDTH = 1.5;
const HALF = 2;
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
  runtime: WorkbenchRuntime,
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

/** 此刻小地图怎么换算：所有卡加上眼前这一块。 */
function projectionNow(
  environment: CanvasEnvironment,
  cards: readonly CardState[],
): MinimapProjection {
  const { viewport } = canvasViewOf(environment.camera.get(), environment.areaSize);
  return minimapProjectionOf([...cards.map((card) => card.rect), viewport], MINIMAP_SIZE);
}

/** 画一帧：每张卡一块颜色（按层序），选中的描一圈，眼前这一块一个亮框。 */
function drawMinimap(
  context: CanvasRenderingContext2D,
  scene: {
    readonly cards: readonly CardState[];
    readonly palette: MinimapPalette;
    readonly focusedCardId: CardId | null;
    readonly environment: CanvasEnvironment;
  },
): void {
  const { cards, palette, focusedCardId, environment } = scene;
  const projection = projectionNow(environment, cards);
  context.clearRect(0, 0, MINIMAP_SIZE.width, MINIMAP_SIZE.height);
  context.lineWidth = LINE_WIDTH;
  for (const card of cards.toSorted((first, second) => first.z - second.z)) {
    const box = minimapRectOf(projection, card.rect);
    context.fillStyle = palette.cards.get(card.id) ?? palette.focused;
    context.fillRect(box.x, box.y, box.w, box.h);
    if (card.id === focusedCardId) {
      context.strokeStyle = palette.focused;
      context.strokeRect(box.x, box.y, box.w, box.h);
    }
  }
  const { viewport } = canvasViewOf(environment.camera.get(), environment.areaSize);
  const frame = minimapRectOf(projection, viewport);
  context.strokeStyle = palette.viewport;
  context.strokeRect(frame.x, frame.y, frame.w, frame.h);
}

/** 镜头一动就在下一帧重画（一帧最多画一次），不走 React。 */
function useMinimapDrawing(
  canvasRef: { readonly current: HTMLCanvasElement | null },
  cards: readonly CardState[],
): void {
  const environment = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const focusedCardId = useUi((ui) => ui.focusedCardId);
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
    const palette = paletteOf(element, cards, runtime);
    let frame = 0;
    const draw = (): void => {
      frame = 0;
      drawMinimap(context, { cards, palette, focusedCardId, environment });
    };
    draw();
    const unsubscribe = environment.camera.subscribe(() => {
      frame ||= requestAnimationFrame(draw);
    });
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, [canvasRef, cards, focusedCardId, environment, runtime]);
}

/** 世界里一点下面最上面那张卡。 */
function topCardAt(cards: readonly CardState[], point: WorldPoint): CardState | undefined {
  const under = cards.filter(({ rect }) => {
    const isInsideX = point.x >= rect.x && point.x <= rect.x + rect.w;
    const isInsideY = point.y >= rect.y && point.y <= rect.y + rect.h;
    return isInsideX && isInsideY;
  });
  return under.toSorted((first, second) => second.z - first.z)[0];
}

/** 让眼前这一块的中心对着世界里的 `point`，缩放不变。 */
function centerCameraOn(environment: CanvasEnvironment, point: WorldPoint): void {
  const { camera, areaSize } = environment;
  const { zoom } = camera.get();
  camera.set({
    x: point.x - areaSize.width / HALF / zoom,
    y: point.y - areaSize.height / HALF / zoom,
    zoom,
  });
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

function MinimapView(props: { readonly cards: readonly CardState[] }): ReactNode {
  const text = useText(messages);
  const environment = useCanvasEnvironment();
  const actions = useCardActions();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useMinimapDrawing(canvasRef, props.cards);
  return (
    <canvas
      ref={canvasRef}
      className={styles.minimap}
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
 * 小地图（需求 0191，设计第 3.6 节）：画布区右下角，按卡片类型的颜色画每张卡，选中的描一圈，眼前这一块是亮框。
 * 开着、画布上有卡、没有放大的卡时才画。
 */
export function Minimap(props: { readonly state: CanvasState }): ReactNode {
  const isShown = useUi((ui) => ui.isMinimapShown);
  const { cards, maximizedCardId } = props.state;
  if (!isShown || cards.length === 0 || maximizedCardId !== null) {
    return null;
  }
  return <MinimapView cards={cards} />;
}
