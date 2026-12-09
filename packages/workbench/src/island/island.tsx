import { Icon, joinClassNames, useModelState, useText } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { beginPointerDrag, PRIMARY_BUTTON, type DragHandlers } from '../drag/pointer-drag.ts';
import { messages } from '../messages.ts';
import { MOTION_EASING, prefersReducedMotion } from '../motion.ts';
import { useSettingsState } from '../runtime-hooks.ts';
import { useUi, useUiStore } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import {
  DEFAULT_ISLAND_PLACEMENT,
  islandBoxOf,
  isVerticalEdge,
  nearestPlacement,
  type IslandPlacement,
  type IslandPoint,
  type IslandSize,
} from './island-geometry.ts';
import { saveIslandPlacement } from './island-prefs.ts';
import styles from './island.module.css';

const TOOLBAR_ROLE = 'toolbar';
const BUTTON_TYPE = 'button';
const GRIP_ICON = 'grip-vertical';
const GRIP_ICON_SIZE = 14;
const GRIP_SELECTOR = '[data-island-grip]';
const HORIZONTAL = 'horizontal';
const VERTICAL = 'vertical';
const NO_TRANSFORM = 'none';
const HIDDEN = 'hidden';
// 松手后滑到贴好的位置
const SNAP_MS = 180;
const HALF = 2;

type Orientation = typeof HORIZONTAL | typeof VERTICAL;

/** 浮岛那一层里的几块：整层（跟画布区一样大）、浮岛、拖动时标出会贴到哪的虚线框、收起时的圆点。 */
interface IslandParts {
  readonly layer: HTMLElement;
  readonly bar: HTMLElement;
  readonly ghost: HTMLElement;
  readonly dot: HTMLElement;
}

interface IslandRefs {
  readonly layer: RefObject<HTMLDivElement | null>;
  readonly bar: RefObject<HTMLDivElement | null>;
  readonly ghost: RefObject<HTMLDivElement | null>;
  readonly dot: RefObject<HTMLButtonElement | null>;
}

function partsOf(refs: IslandRefs): IslandParts | null {
  const { layer, bar, ghost, dot } = refs;
  if (layer.current === null || bar.current === null) {
    return null;
  }
  if (ghost.current === null || dot.current === null) {
    return null;
  }
  return { layer: layer.current, bar: bar.current, ghost: ghost.current, dot: dot.current };
}

function translateOf(point: IslandPoint): string {
  return `translate(${String(point.x)}px, ${String(point.y)}px)`;
}

function sizeOf(element: HTMLElement): IslandSize {
  return { width: element.offsetWidth, height: element.offsetHeight };
}

/**
 * 按位置摆好浮岛和圆点：只写 transform。浮岛和圆点都以圆点的中心为原点缩放，收起时浮岛缩进圆点里、展开时从圆点长出来
 * （设计第 10.2 节）。两个元素没挪之前都在这一层的左上角，所以原点直接写这一层里的坐标。
 * 这一层没显示出来（没有画布、开着设置）时量不到大小，什么都不做。
 */
function layOut(parts: IslandParts, placement: IslandPlacement): void {
  const area = sizeOf(parts.layer);
  if (area.width === 0 || area.height === 0) {
    return;
  }
  const barBox = islandBoxOf(placement, sizeOf(parts.bar), area);
  const dotBox = islandBoxOf(placement, sizeOf(parts.dot), area);
  parts.bar.style.transform = translateOf(barBox);
  parts.dot.style.transform = translateOf(dotBox);
  const origin = `${String(dotBox.x + dotBox.width / HALF)}px ${String(dotBox.y + dotBox.height / HALF)}px`;
  parts.bar.style.transformOrigin = origin;
  parts.dot.style.transformOrigin = origin;
}

/** 浮岛换个方向摆时多大：复制一份不显示的量一下。只在开拖时量一次。 */
function measureAs(bar: HTMLElement, orientation: Orientation): IslandSize {
  if (bar.dataset.orientation === orientation) {
    return sizeOf(bar);
  }
  const copy = bar.cloneNode(true);
  if (!(copy instanceof HTMLElement)) {
    return sizeOf(bar);
  }
  copy.dataset.orientation = orientation;
  copy.style.visibility = HIDDEN;
  copy.style.transform = NO_TRANSFORM;
  bar.after(copy);
  const size = sizeOf(copy);
  copy.remove();
  return size;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 拖浮岛要用的：怎么贴好、怎么回到原处。 */
interface IslandDragContext {
  readonly parts: IslandParts;
  readonly drop: (placement: IslandPlacement) => void;
  readonly settle: (shouldAnimate: boolean) => void;
  readonly closeMenu: () => void;
}

/** 开拖时量好的：这一层和浮岛的框、按住的是浮岛上哪一点、横竖两种摆法各多大。拖动中不再读布局。 */
interface IslandDragFrame {
  readonly layerBox: DOMRect;
  readonly barBox: DOMRect;
  readonly grab: IslandPoint;
  sizes: { readonly horizontal: IslandSize; readonly vertical: IslandSize };
}

function endLift(parts: IslandParts): void {
  Reflect.deleteProperty(parts.bar.dataset, 'lifting');
  Reflect.deleteProperty(parts.ghost.dataset, 'shown');
}

/** 浮岛跟着指针走，虚线框标出松手会贴到哪；返回会贴到哪。只写 transform 和虚线框的大小。 */
function followPointer(
  parts: IslandParts,
  frame: IslandDragFrame,
  pointer: IslandPoint,
): IslandPlacement {
  const { layerBox, barBox, grab, sizes } = frame;
  const area = { width: layerBox.width, height: layerBox.height };
  const position = {
    x: clamp(pointer.x - layerBox.left - grab.x, 0, area.width - barBox.width),
    y: clamp(pointer.y - layerBox.top - grab.y, 0, area.height - barBox.height),
  };
  parts.bar.style.transform = translateOf(position);
  const center = { x: position.x + barBox.width / HALF, y: position.y + barBox.height / HALF };
  const target = nearestPlacement({ center, sizes, area });
  const ghostSize = isVerticalEdge(target.edge) ? sizes.vertical : sizes.horizontal;
  const ghostBox = islandBoxOf(target, ghostSize, area);
  parts.ghost.style.transform = translateOf(ghostBox);
  parts.ghost.style.width = `${String(ghostBox.width)}px`;
  parts.ghost.style.height = `${String(ghostBox.height)}px`;
  return target;
}

/**
 * 拖浮岛（设计第 10.2 节）：从握把拖一动就算，从按钮上拖过 4 像素才算、不到就是点按钮。拖动中浮岛跟着指针走、虚线框标出
 * 松手会贴到哪，都直接写 transform，不走 React、不读布局（开拖时量好）。松手贴到最近的那条边，Esc 回原处。
 */
function startIslandDrag(event: PointerEvent, context: IslandDragContext): void {
  const { parts } = context;
  const isFromGrip =
    event.target instanceof Element && event.target.closest(GRIP_SELECTOR) !== null;
  if (isFromGrip) {
    // 不然按住握把一拖就开始选字
    event.preventDefault();
  }
  const barBox = parts.bar.getBoundingClientRect();
  const frame: IslandDragFrame = {
    layerBox: parts.layer.getBoundingClientRect(),
    barBox,
    grab: { x: event.clientX - barBox.left, y: event.clientY - barBox.top },
    sizes: { horizontal: sizeOf(parts.bar), vertical: sizeOf(parts.bar) },
  };
  let target = DEFAULT_ISLAND_PLACEMENT;
  const { pointerId, button, clientX, clientY } = event;
  const down = { pointerId, button, clientX, clientY, currentTarget: parts.bar };
  const handlers: DragHandlers = {
    start: () => {
      frame.sizes = {
        horizontal: measureAs(parts.bar, HORIZONTAL),
        vertical: measureAs(parts.bar, VERTICAL),
      };
      parts.bar.dataset.lifting = 'true';
      parts.ghost.dataset.shown = 'true';
      context.closeMenu();
    },
    move: (moveEvent) => {
      target = followPointer(parts, frame, { x: moveEvent.clientX, y: moveEvent.clientY });
    },
    drop: () => {
      endLift(parts);
      context.drop(target);
    },
    cancel: () => {
      endLift(parts);
      context.settle(true);
    },
  };
  beginPointerDrag(down, handlers, { startDistance: isFromGrip ? 0 : undefined });
}

/**
 * 摆浮岛：位置变了（松手贴好、双击握把）、这一层或浮岛自己的大小变了（改窗口大小、里面的字变宽）就按位置重新摆，
 * 窗口变了按在边上的比例摆，不会跑出去。返回「现在就摆一次」，`shouldAnimate` 时从原来的地方滑过去。
 */
function useIslandLayout(
  refs: IslandRefs,
  placement: IslandPlacement,
): { readonly settle: (shouldAnimate: boolean) => void; readonly animateNext: () => void } {
  const placementRef = useRef(placement);
  const shouldAnimateNextRef = useRef(false);
  const settle = useCallback(
    (shouldAnimate: boolean) => {
      const parts = partsOf(refs);
      if (parts === null) {
        return;
      }
      const from = parts.bar.style.transform;
      layOut(parts, placementRef.current);
      const to = parts.bar.style.transform;
      if (shouldAnimate && from !== to && !prefersReducedMotion()) {
        parts.bar.animate([{ transform: from }, { transform: to }], {
          duration: SNAP_MS,
          easing: MOTION_EASING,
        });
      }
    },
    [refs],
  );
  useLayoutEffect(() => {
    placementRef.current = placement;
    settle(shouldAnimateNextRef.current);
    shouldAnimateNextRef.current = false;
  }, [placement, settle]);
  useEffect(() => {
    const parts = partsOf(refs);
    if (parts === null) {
      return undefined;
    }
    // 这一层从藏着变成显示出来（切回画布、关掉设置），大小从 0 变成画布区那么大，也是在这里摆好
    const observer = new ResizeObserver(() => {
      // 拖动中浮岛跟着指针，不按位置摆
      if (parts.bar.dataset.lifting !== 'true') {
        settle(false);
      }
    });
    for (const element of [parts.layer, parts.bar, parts.dot]) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [refs, settle]);
  const animateNext = useCallback(() => {
    shouldAnimateNextRef.current = true;
  }, []);
  return { settle, animateNext };
}

/** 浮岛显不显示：有画布、没开设置时才有。设置开着、一张画布都没有时的样子在 0196 里补。 */
function useIsIslandShown(): boolean {
  const { runtime } = useWorkbench();
  const { activeCanvasId } = useModelState(runtime.canvasList);
  const { isOpen: isSettingsOpen } = useSettingsState();
  return activeCanvasId !== null && !isSettingsOpen;
}

/** 松手贴好、双击握把：记下新位置（这台电脑上），滑过去。 */
function useDropIsland(animateNext: () => void): (placement: IslandPlacement) => void {
  const { runtime } = useWorkbench();
  const ui = useUiStore();
  return useCallback(
    (next: IslandPlacement) => {
      animateNext();
      ui.getState().placeIsland(next);
      saveIslandPlacement(next, (message, error) => runtime.reportError(message, error));
    },
    [ui, runtime, animateNext],
  );
}

/** 在浮岛上按下就开始跟踪拖动；收成圆点时不能拖。浮岛里的按钮是画布经 portal 画进来的，只能在 DOM 上接。 */
function useIslandDragging(
  refs: IslandRefs,
  context: Pick<IslandDragContext, 'drop' | 'settle'>,
): void {
  const ui = useUiStore();
  const { drop, settle } = context;
  useEffect(() => {
    const parts = partsOf(refs);
    if (parts === null) {
      return undefined;
    }
    const closeMenu = (): void => ui.getState().closeMenu();
    const handleDown = (event: PointerEvent): void => {
      if (event.button !== PRIMARY_BUTTON || ui.getState().isIslandCollapsed) {
        return;
      }
      startIslandDrag(event, { parts, drop, settle, closeMenu });
    };
    parts.bar.addEventListener('pointerdown', handleDown);
    return () => parts.bar.removeEventListener('pointerdown', handleDown);
  }, [refs, ui, drop, settle]);
}

/** 浮岛那一层里几块的 ref，收成一个对象只建一次，给 effect 当依赖不会每次都变。 */
function useIslandRefs(): IslandRefs {
  const layer = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLButtonElement>(null);
  return useMemo(() => ({ layer, bar, ghost, dot }), []);
}

/**
 * 浮岛（需求 0195）：画布区上面一个能拖动的浮块，取代原来的状态栏。握把，加上当前画布交进来的那一段（卡数、缩放比例、
 * n 张叠着），整块能拖，松手贴到最近的那条边、停在松手的位置，记在这台电脑上；双击握把回右下角。⌘\ 收成一个圆点，
 * 点圆点或再按一次回来。`slotRef` 接住留给当前画布的那一段（见 `island-slot.ts`）。
 */
export function Island(props: {
  readonly className?: string | undefined;
  readonly slotRef: (element: HTMLDivElement | null) => void;
}): ReactNode {
  const text = useText(messages);
  const placement = useUi((state) => state.islandPlacement);
  const isCollapsed = useUi((state) => state.isIslandCollapsed);
  const toggleCollapsed = useUi((state) => state.toggleIslandCollapsed);
  const isShown = useIsIslandShown();
  const refs = useIslandRefs();
  const { settle, animateNext } = useIslandLayout(refs, placement);
  const drop = useDropIsland(animateNext);
  useIslandDragging(refs, { drop, settle });
  const orientation = isVerticalEdge(placement.edge) ? VERTICAL : HORIZONTAL;
  return (
    <div
      ref={refs.layer}
      className={joinClassNames(styles.layer, props.className)}
      hidden={!isShown}
      data-island-layer
      data-collapsed={isCollapsed}
    >
      <div ref={refs.ghost} className={styles.ghost} />
      <div
        ref={refs.bar}
        className={styles.island}
        role={TOOLBAR_ROLE}
        aria-label={text.island}
        aria-orientation={orientation}
        data-island-edge={placement.edge}
        data-orientation={orientation}
        inert={isCollapsed}
      >
        <span
          className={styles.grip}
          data-island-grip
          title={text.islandGrip}
          onDoubleClick={() => drop(DEFAULT_ISLAND_PLACEMENT)}
        >
          <Icon name={GRIP_ICON} size={GRIP_ICON_SIZE} />
        </span>
        <div ref={props.slotRef} className={styles.slot} />
      </div>
      <button
        ref={refs.dot}
        type={BUTTON_TYPE}
        className={styles.dot}
        aria-label={text.islandDot}
        title={text.islandDot}
        inert={!isCollapsed}
        data-island-dot
        onClick={toggleCollapsed}
      >
        <span className={styles.dotMark} />
      </button>
    </div>
  );
}
