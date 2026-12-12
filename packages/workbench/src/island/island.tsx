import {
  avoidContract,
  settingsAnchorReporter,
  settingsEntryContract,
  type PixelRect,
  type SettingsAnchorReporter,
} from '@openatelier/sdk';
import type { AppUpdateSignal } from '@openatelier/client-core';
import {
  beginPointerDrag,
  type DragHandlers,
  Icon,
  isVerticalEdge,
  joinClassNames,
  MOTION_EASING,
  overlaysContract,
  prefersReducedMotion,
  PRIMARY_BUTTON,
  useText,
  SHELL_ICON,
  useIsSettingsOpen,
} from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { messages } from '../messages.ts';
import { useShellService } from '../shell-service.ts';
import { useIsland, useIslandStore } from './island-store.ts';
import {
  DEFAULT_ISLAND_PLACEMENT,
  islandBoxOf,
  nearestPlacement,
  type IslandPlacement,
  type IslandPoint,
  type IslandSize,
} from './island-geometry.ts';
import { TRAFFIC_CHIP_CORNER } from '../window-chrome/traffic-chip.ts';
import { useHasWindowControls } from '../window-chrome/window-controls.ts';
import { IslandBackButton, IslandCanvasButton, IslandGearButton } from './island-buttons.tsx';
import { IslandPanelView, useIslandPanels, type IslandPanels } from './island-panels.tsx';
import { saveIslandPlacement } from './island-prefs.ts';
import { useShellPrefs } from '../prefs.ts';
import { IslandUpdateButton } from './island-update-button.tsx';
import { isUpdateButtonShown, useIslandUpdate, type IslandUpdate } from './use-island-update.ts';
import styles from './island.module.css';

const TOOLBAR_ROLE = 'toolbar';
const BUTTON_TYPE = 'button';
const GRIP_ICON = 'grip';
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
  readonly gear: RefObject<HTMLButtonElement | null>;
  readonly canvasButton: RefObject<HTMLButtonElement | null>;
  readonly updateButton: RefObject<HTMLButtonElement | null>;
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

/** 排版出来的大小：带小数、不受 transform 和 scale 影响。offsetWidth 会取整，浮岛里有字时差半个像素就贴不齐边。 */
function sizeOf(element: HTMLElement): IslandSize {
  const style = getComputedStyle(element);
  return {
    width: Number.parseFloat(style.width) || 0,
    height: Number.parseFloat(style.height) || 0,
  };
}

/**
 * 按位置摆好浮岛和圆点：只写 transform。浮岛和圆点都以圆点的中心为原点缩放，收起时浮岛缩进圆点里、展开时从圆点长出来
 * （设计第 10.2 节）。两个元素没挪之前都在这一层的左上角，所以原点直接写这一层里的坐标。
 * 这一层没显示出来（没有画布、开着设置）时量不到大小，什么都不做。
 */
function layOut(
  parts: IslandParts,
  placement: IslandPlacement,
  corner: IslandSize | undefined,
): { readonly bar: PixelRect; readonly dot: PixelRect } | null {
  const area = { ...sizeOf(parts.layer), corner };
  if (area.width === 0 || area.height === 0) {
    return null;
  }
  const barBox = islandBoxOf(placement, sizeOf(parts.bar), area);
  const dotBox = islandBoxOf(placement, sizeOf(parts.dot), area);
  parts.bar.style.transform = translateOf(barBox);
  parts.dot.style.transform = translateOf(dotBox);
  const origin = `${String(dotBox.x + dotBox.width / HALF)}px ${String(dotBox.y + dotBox.height / HALF)}px`;
  parts.bar.style.transformOrigin = origin;
  parts.dot.style.transformOrigin = origin;
  return { bar: barBox, dot: dotBox };
}

/**
 * 浮岛和设置入口（齿轮）的屏幕框（需求 0196）：浮岛收成圆点时两个都是圆点的框；没摆出来是 `null`。
 * 齿轮的框按它在浮岛里的偏移加上浮岛贴好的位置算，不直接用它此刻的位置：浮岛可能正滑向贴好的地方。
 */
/** 浮岛此刻在屏幕上的框，和齿轮（设置入口）的框。 */
interface IslandBoxes {
  readonly box: PixelRect | null;
  readonly settingsEntryBox: PixelRect | null;
}

function screenBoxesOf(
  parts: IslandParts,
  laid: { readonly bar: PixelRect; readonly dot: PixelRect } | null,
  input: { readonly gear: HTMLElement | null; readonly isCollapsed: boolean },
): IslandBoxes {
  if (laid === null) {
    return { box: null, settingsEntryBox: null };
  }
  const layerBox = parts.layer.getBoundingClientRect();
  const toScreen = (box: PixelRect): PixelRect => ({
    x: layerBox.left + box.x,
    y: layerBox.top + box.y,
    width: box.width,
    height: box.height,
  });
  if (input.isCollapsed || input.gear === null) {
    const dot = toScreen(laid.dot);
    return { box: input.isCollapsed ? dot : toScreen(laid.bar), settingsEntryBox: dot };
  }
  // 齿轮在浮岛里的偏移：两个框相减，浮岛正滑着也不变；offsetLeft 会取整，浮岛里有字时差不到一个像素
  const gearRect = input.gear.getBoundingClientRect();
  const barRect = parts.bar.getBoundingClientRect();
  const gearBox = {
    x: laid.bar.x + gearRect.left - barRect.left,
    y: laid.bar.y + gearRect.top - barRect.top,
    width: gearRect.width,
    height: gearRect.height,
  };
  return { box: toScreen(laid.bar), settingsEntryBox: toScreen(gearBox) };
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
  /** 左上角要让开的那一角，开拖时定下。 */
  readonly corner: IslandSize | undefined;
  /** 一拖起来就收起菜单和从浮岛弹出的面板。 */
  readonly closePopovers: () => void;
}

/** 开拖时量好的：这一层和浮岛的框、按住的是浮岛上哪一点、横竖两种摆法各多大。拖动中不再读布局。 */
interface IslandDragFrame {
  readonly layerBox: DOMRect;
  readonly barBox: DOMRect;
  readonly grab: IslandPoint;
  readonly corner: IslandSize | undefined;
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
  const area = { width: layerBox.width, height: layerBox.height, corner: frame.corner };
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
    corner: context.corner,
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
      context.closePopovers();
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
 * 把齿轮的框报给设置入口（需求 0269）：设置是插件，提供方可能还没来，来了再报一次；面板从齿轮长出来。过渡用：0276 齿轮变成
 * 设置自己的按钮以后删。回「报这个框」。
 */
function useSettingsAnchor(): (box: PixelRect | null) => void {
  const entry = useShellService(settingsEntryContract);
  const reporterRef = useRef<SettingsAnchorReporter | null>(null);
  const lastBoxRef = useRef<PixelRect | null>(null);
  useEffect(() => {
    const reporter = settingsAnchorReporter(entry);
    reporterRef.current = reporter;
    // 摆浮岛在这之前就量过一次：补报
    reporter.report(lastBoxRef.current);
    return () => {
      reporter.stop();
      reporterRef.current = null;
    };
  }, [entry]);
  return useCallback((box: PixelRect | null) => {
    lastBoxRef.current = box;
    reporterRef.current?.report(box);
  }, []);
}

/**
 * 摆浮岛：位置变了（松手贴好、双击握把）、这一层或浮岛自己的大小变了（改窗口大小、里面的字变宽）就按位置重新摆，
 * 窗口变了按在边上的比例摆，不会跑出去。返回「现在就摆一次」，`shouldAnimate` 时从原来的地方滑过去。
 */
function useIslandLayout(
  refs: IslandRefs,
  placement: IslandPlacement,
  corner: IslandSize | undefined,
): IslandLayout {
  const island = useIslandStore();
  const avoid = useShellService(avoidContract);
  const reportAnchor = useSettingsAnchor();
  const placementRef = useRef(placement);
  const cornerRef = useRef(corner);
  const shouldAnimateNextRef = useRef(false);
  const settle = useCallback(
    (shouldAnimate: boolean) => {
      const parts = partsOf(refs);
      if (parts === null) {
        return;
      }
      const from = parts.bar.style.transform;
      const laid = layOut(parts, placementRef.current, cornerRef.current);
      const { isCollapsed } = island.getState();
      const boxes = screenBoxesOf(parts, laid, { gear: refs.gear.current, isCollapsed });
      avoid.report({ box: boxes.box });
      reportAnchor(boxes.settingsEntryBox);
      const to = parts.bar.style.transform;
      if (shouldAnimate && from !== to && !prefersReducedMotion()) {
        parts.bar.animate([{ transform: from }, { transform: to }], {
          duration: SNAP_MS,
          easing: MOTION_EASING,
        });
      }
    },
    [refs, island, avoid, reportAnchor],
  );
  useLayoutEffect(() => {
    placementRef.current = placement;
    cornerRef.current = corner;
    settle(shouldAnimateNextRef.current);
    shouldAnimateNextRef.current = false;
  }, [placement, corner, settle]);
  useRelayout(refs, settle);
  const animateNext = useCallback(() => {
    shouldAnimateNextRef.current = true;
  }, []);
  const cornerOf = useCallback(() => cornerRef.current, []);
  return { settle, animateNext, cornerOf };
}

/** 摆浮岛要用的：现在就摆一次、下次摆的时候滑过去、左上角此刻要让开哪一角。 */
interface IslandLayout {
  readonly settle: (shouldAnimate: boolean) => void;
  readonly animateNext: () => void;
  readonly cornerOf: () => IslandSize | undefined;
}

/**
 * 什么时候要按位置重摆一次：这一层或浮岛、圆点的大小变了（改窗口大小、里面的字变宽、设置开关换了按钮），收起、展开了
 * （登记给内核的框换成圆点的或换回来）。拖动中浮岛跟着指针，不按位置摆。
 */
function useRelayout(refs: IslandRefs, settle: (shouldAnimate: boolean) => void): void {
  const island = useIslandStore();
  useEffect(() => {
    const parts = partsOf(refs);
    if (parts === null) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      if (parts.bar.dataset.lifting !== 'true') {
        settle(false);
      }
    });
    for (const element of [parts.layer, parts.bar, parts.dot]) {
      observer.observe(element);
    }
    const unsubscribe = island.subscribe((state, previous) => {
      if (state.isCollapsed !== previous.isCollapsed) {
        settle(false);
      }
    });
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [refs, island, settle]);
}

/** 松手贴好、双击握把：记下新位置（这台电脑上），滑过去。 */
function useDropIsland(animateNext: () => void): (placement: IslandPlacement) => void {
  const prefs = useShellPrefs();
  const island = useIslandStore();
  return useCallback(
    (next: IslandPlacement) => {
      animateNext();
      island.getState().place(next);
      saveIslandPlacement(next, prefs);
    },
    [island, prefs, animateNext],
  );
}

/** 在浮岛上按下就开始跟踪拖动；收成圆点时不能拖。浮岛里的按钮是画布经 portal 画进来的，只能在 DOM 上接。 */
function useIslandDragging(
  refs: IslandRefs,
  context: Pick<IslandDragContext, 'drop' | 'settle'> & {
    readonly closePanels: () => void;
    readonly cornerOf: () => IslandSize | undefined;
  },
): void {
  const island = useIslandStore();
  const overlays = useShellService(overlaysContract);
  const { drop, settle, closePanels, cornerOf } = context;
  useEffect(() => {
    const parts = partsOf(refs);
    if (parts === null) {
      return undefined;
    }
    const closePopovers = (): void => {
      overlays.closeMenu();
      closePanels();
    };
    const handleDown = (event: PointerEvent): void => {
      if (event.button !== PRIMARY_BUTTON || island.getState().isCollapsed) {
        return;
      }
      startIslandDrag(event, { parts, drop, settle, closePopovers, corner: cornerOf() });
    };
    parts.bar.addEventListener('pointerdown', handleDown);
    return () => parts.bar.removeEventListener('pointerdown', handleDown);
  }, [refs, island, overlays, drop, settle, closePanels, cornerOf]);
}

/** 浮岛那一层里几块的 ref，收成一个对象只建一次，给 effect 当依赖不会每次都变。 */
function useIslandRefs(): IslandRefs {
  const layer = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLButtonElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const canvasButton = useRef<HTMLButtonElement>(null);
  const updateButton = useRef<HTMLButtonElement>(null);
  return useMemo(() => ({ layer, bar, ghost, dot, gear, canvasButton, updateButton }), []);
}

/**
 * 浮岛（需求 0195、0196）：画布区上面一个能拖动的浮块，取代原来的状态栏和左侧图标栏。握把 · 画布按钮（点开画布列表）·
 * 当前画布交进来的那一段（卡数、缩放比例、n 张叠着）· 齿轮；设置开着时只留握把 · ← 主页 · 亮着的齿轮。整块能拖，松手贴到
 * 最近的那条边、停在松手的位置，记在这台电脑上；双击握把回右下角。⌘\ 收成一个圆点，点圆点或再按一次回来。
 * `slotRef` 接住留给当前画布的那一段（见 `island-slot.ts`）。浮岛的框和齿轮的框交给 `ui-store`（`islandBox`、`settingsOrigin`）。
 */
export function Island(props: {
  readonly className?: string | undefined;
  readonly slotRef: (element: HTMLDivElement | null) => void;
}): ReactNode {
  const text = useText(messages);
  const placement = useIsland((state) => state.placement);
  const isCollapsed = useIsland((state) => state.isCollapsed);
  const isSettingsOpen = useIsSettingsOpen(useShellService(settingsEntryContract));
  const refs = useIslandRefs();
  const panels = useIslandPanels();
  // 有红绿灯那块时，浮岛贴到左上角附近要让开它；红绿灯出现、消失（进出全屏）时重新摆（需求 0197）
  const corner = useHasWindowControls() ? TRAFFIC_CHIP_CORNER : undefined;
  const { settle, animateNext, cornerOf } = useIslandLayout(refs, placement, corner);
  const drop = useDropIsland(animateNext);
  useIslandDragging(refs, { drop, settle, closePanels: panels.closeNow, cornerOf });
  useClosePanelsWhenHidden(panels.closeNow, isCollapsed || isSettingsOpen);
  const update = useIslandUpdate({
    barRef: refs.bar,
    isHidden: isCollapsed || isSettingsOpen,
    openPanel: panels.openUpdate,
  });
  const orientation = isVerticalEdge(placement.edge) ? VERTICAL : HORIZONTAL;
  return (
    <div
      ref={refs.layer}
      className={joinClassNames(styles.layer, props.className)}
      data-island-layer
      data-collapsed={isCollapsed}
      data-settings-open={isSettingsOpen}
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
        <IslandBarContents
          refs={refs}
          panels={panels}
          slotRef={props.slotRef}
          update={update}
          onGripDoubleClick={() => drop(DEFAULT_ISLAND_PLACEMENT)}
        />
      </div>
      <IslandDot dotRef={refs.dot} isCollapsed={isCollapsed} signal={update.view.signal} />
      <IslandPanelView
        panels={panels}
        barRef={refs.bar}
        canvasButtonRef={refs.canvasButton}
        updateButtonRef={refs.updateButton}
        update={update}
        edge={placement.edge}
      />
    </div>
  );
}

/** ⌘\ 收起时浮岛缩成的圆点：点它展开回来。更新按钮该出的时候右上角也带个小圆点（设计第 9.1 节）。 */
function IslandDot(props: {
  readonly dotRef: RefObject<HTMLButtonElement | null>;
  readonly isCollapsed: boolean;
  readonly signal: AppUpdateSignal;
}): ReactNode {
  const text = useText(messages);
  const toggleCollapsed = useIsland((state) => state.toggleCollapsed);
  return (
    <button
      ref={props.dotRef}
      type={BUTTON_TYPE}
      className={styles.dot}
      aria-label={text.islandDot}
      title={text.islandDot}
      inert={!props.isCollapsed}
      data-island-dot
      onClick={toggleCollapsed}
    >
      <span className={styles.dotMark} />
      {props.signal === 'none' ? null : (
        <span
          className={joinClassNames(styles.hintDot, styles.onDot)}
          data-update-signal={props.signal}
        />
      )}
    </button>
  );
}

/**
 * 浮岛里从左到右：握把 · 画布按钮（设置开着时是「← 主页」）· 当前画布交进来的那一段 · 更新按钮（该出的时候）· 齿轮。
 */
function IslandBarContents(props: {
  readonly refs: IslandRefs;
  readonly panels: IslandPanels;
  readonly slotRef: (element: HTMLDivElement | null) => void;
  readonly update: IslandUpdate;
  readonly onGripDoubleClick: () => void;
}): ReactNode {
  const { refs, panels, update } = props;
  const text = useText(messages);
  const isSettingsOpen = useIsSettingsOpen(useShellService(settingsEntryContract));
  // 面板缩回去的那一下按钮也还在：面板是从它那里长出来、缩回去的
  const isUpdatePanelShown = panels.panel?.kind === 'update';
  const isPreparingInstall = update.install.progress.kind === 'preparing';
  return (
    <>
      <span
        className={styles.grip}
        data-island-grip
        title={text.islandGrip}
        onDoubleClick={props.onGripDoubleClick}
      >
        <Icon name={GRIP_ICON} size={GRIP_ICON_SIZE} variant={SHELL_ICON} />
      </span>
      {isSettingsOpen ? (
        <IslandBackButton />
      ) : (
        <IslandCanvasButton
          buttonRef={refs.canvasButton}
          isListOpen={panels.panel?.kind === 'list' && !panels.isClosing}
          onToggleList={panels.toggleList}
        />
      )}
      <div ref={props.slotRef} className={styles.slot} />
      {update.entry === undefined ? null : (
        <IslandUpdateButton
          buttonRef={refs.updateButton}
          signal={update.view.signal}
          isShown={isUpdateButtonShown(update, {
            isPanelShown: isUpdatePanelShown,
            isSettingsOpen,
          })}
          isPanelOpen={isUpdatePanelShown && !panels.isClosing}
          isPreparing={isPreparingInstall}
          onToggle={panels.toggleUpdate}
        />
      )}
      <IslandGearButton buttonRef={refs.gear} />
    </>
  );
}

/** 收成圆点、打开设置时，从浮岛弹出的面板马上收掉。 */
function useClosePanelsWhenHidden(closeNow: () => void, isHidden: boolean): void {
  useEffect(() => {
    if (isHidden) {
      closeNow();
    }
  }, [closeNow, isHidden]);
}
