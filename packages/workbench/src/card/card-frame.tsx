import {
  cameraAtActualSize,
  cellSpanOf,
  isSameRect,
  type Camera,
  type CardState,
  type CellSize,
  type ResizeEdge,
  type WorldRect,
} from '@openatelier/client-core';
import { useText } from '@openatelier/ui';
import {
  memo,
  useCallback,
  useRef,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { flyCamera } from '../canvas/camera-flight.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDrag } from '../canvas/drag-store.ts';
import { useCardMove } from '../drag/card-move.ts';
import { useCardResize } from '../drag/card-resize.ts';
import { PRIMARY_BUTTON } from '../drag/pointer-drag.ts';
import { useTabDrag } from '../drag/tab-drag.ts';
import { messages } from '../messages.ts';
import { SLIDE_MS, useUi } from '../ui-store.ts';
import { useCardEnterMotion } from './arrival-motion.ts';
import { useCardActions, type CardActions } from './card-actions.ts';
import { CardBox } from './card-box.tsx';
import { CardSummary } from './card-summary.tsx';
import styles from './card.module.css';
import { CardHeaderButtons } from './header-buttons.tsx';
import {
  maximizedTransformOf,
  useMaximizeMotion,
  type MaximizedBox,
  type MaximizeFrames,
} from './maximize-motion.ts';
import { TabBody } from './tab-body.tsx';
import { useTabMenu, type OpenTabMenu } from './tab-menu.ts';
import { TabStrip, useTabStripWidth } from './tab-strip.tsx';

const RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const CARD_ROLE = 'group';
const HEADER_CONTROLS = 'button, [data-tab-id]';
const BUTTONS = 'button';
const RESIZE_HANDLE = '[data-edge]';
const CLOSE_CARD_BUTTON = '[data-close-card]';
// 整理时卡滑到新位置（设计第 3.6 节）
const SLIDE_TRANSITION = `transform ${String(SLIDE_MS)}ms var(--oa-ease)`;

/** 一张卡这一刻怎么画：在世界里哪一块、叠在第几层、是不是放大、是不是被放大的卡挡住、能不能拖动和缩放。 */
export interface CardLayout {
  readonly rect: WorldRect;
  readonly z: number;
  /** 一格多大：卡片占几列几行由它反推，交给页签的视图（需求 0186）。 */
  readonly cell: CellSize;
  readonly isMaximized: boolean;
  /** 放大着时铺满画布区（让开浮岛那一条，需求 0195）：此刻的镜头和铺满的那一块。 */
  readonly maximized: { readonly camera: Camera; readonly box: MaximizedBox } | undefined;
  readonly isHidden: boolean;
  /** 离开了眼前、还没卸掉：不画，实例和状态都在（需求 0193）。 */
  readonly isParked: boolean;
  /** 一键整理或撤销整理时正滑到新位置（需求 0194）：transform 带过渡。 */
  readonly isSliding: boolean;
  /** 有卡在放大时谁都不能拖、不能缩放。 */
  readonly isMovable: boolean;
  readonly isResizable: boolean;
}

// 页签条上的页签、只有一个页签时的标题，都按页签 id 标着（card/tab-strip.tsx）
function tabElementIn(header: HTMLElement, tabId: string): HTMLElement | undefined {
  const selector = `[data-tab-id="${tabId}"], [data-sole-tab-id="${tabId}"]`;
  return header.querySelector<HTMLElement>(selector) ?? undefined;
}

function isOnControl(target: EventTarget, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

/** 右键出当前页签的菜单：标题栏上、缩略和摘要档里卡上任何地方都是它；`header` 给了就把描线描在当前页签上。 */
function openActiveTabMenu(
  event: MouseEvent,
  target: {
    readonly card: CardState;
    readonly openTabMenu: OpenTabMenu;
    readonly header?: HTMLElement;
  },
): void {
  event.preventDefault();
  event.stopPropagation();
  const { card, header } = target;
  const activeTab = card.tabs.find((tab) => tab.id === card.activeTabId);
  if (activeTab !== undefined) {
    const anchor = { x: event.clientX, y: event.clientY };
    const tabElement = header === undefined ? undefined : tabElementIn(header, activeTab.id);
    target.openTabMenu(activeTab, anchor, tabElement);
  }
}

function CardHeader(props: {
  readonly card: CardState;
  readonly layout: CardLayout;
  readonly actions: CardActions;
}): ReactNode {
  const { card, layout, actions } = props;
  const text = useText(messages);
  const openTabMenu = useTabMenu(card, layout.isMaximized);
  const headerRef = useRef<HTMLElement>(null);
  const stripWidth = useTabStripWidth(headerRef, card);
  const startMove = useCardMove(card, actions);
  const startTabDrag = useTabDrag(card, actions);
  // 放大着时标题栏跟铺满的那一块一样宽
  const headerWidth = layout.maximized?.box.width ?? layout.rect.w;
  return (
    <header
      ref={headerRef}
      className={styles.header}
      data-card-header={card.id}
      onPointerDown={(event) => {
        if (layout.isMovable && !isOnControl(event.target, HEADER_CONTROLS)) {
          startMove(event);
        }
      }}
      onDoubleClick={(event) => {
        if (!isOnControl(event.target, BUTTONS)) {
          actions.toggleMaximize(card);
        }
      }}
      onContextMenu={(event) => {
        // 标题栏空白处和按钮上：出当前页签的菜单，描线描在当前页签上
        openActiveTabMenu(event, { card, openTabMenu, header: event.currentTarget });
      }}
    >
      <TabStrip
        card={card}
        actions={actions}
        onTabPointerDown={startTabDrag}
        onTabMenu={openTabMenu}
      />
      <span className={styles.spacer} />
      {layout.isMaximized ? <span className={styles.maximizedTag}>{text.maximizedTag}</span> : null}
      <CardHeaderButtons
        card={card}
        isMaximized={layout.isMaximized}
        width={headerWidth}
        stripWidth={stripWidth}
      />
    </header>
  );
}

function ResizeHandles(props: {
  readonly card: CardState;
  readonly actions: CardActions;
}): ReactNode {
  const text = useText(messages);
  const startResize = useCardResize(props.card, props.actions);
  return RESIZE_EDGES.map((edge) => (
    <span
      key={edge}
      className={styles.resizeHandle}
      data-edge={edge}
      title={text.resizeHandle}
      onPointerDown={(event) => startResize(event, edge)}
    />
  ));
}

// 卡怎么画的那几个开关：变了哪个都要重画
const LAYOUT_FLAGS = [
  'isMaximized',
  'isHidden',
  'isParked',
  'isSliding',
  'isMovable',
  'isResizable',
] as const satisfies readonly (keyof CardLayout)[];

/** 卡片框的属性：卡（不可变，没改就是同一个对象）和画布算给它的位置。 */
interface CardFrameProps {
  readonly card: CardState;
  readonly layout: CardLayout;
}

/**
 * 画布每次重算都给每张卡一个新的位置对象；按值比，位置、大小、状态都没变的卡就不重画（需求 0023）。
 */
function isSameCardFrame(previous: CardFrameProps, next: CardFrameProps): boolean {
  const before = previous.layout;
  const after = next.layout;
  const isSamePlace =
    previous.card === next.card &&
    isSameRect(before.rect, after.rect) &&
    before.z === after.z &&
    before.cell === after.cell &&
    before.maximized === after.maximized;
  return isSamePlace && LAYOUT_FLAGS.every((flag) => before[flag] === after[flag]);
}

/**
 * 卡在世界层里的位置（需求 0186）：用 `transform` 摆，不用 left、top，拖动时直接改 transform 就跟着指针走。
 * 放大着时铺满画布区让开浮岛以后的那一块（{@link maximizedTransformOf}）。
 */
function frameStyleOf(layout: CardLayout): CSSProperties {
  const { maximized } = layout;
  if (layout.isMaximized && maximized !== undefined) {
    const { camera, box } = maximized;
    return {
      transform: maximizedTransformOf(camera, box),
      width: box.width,
      height: box.height,
    };
  }
  const { rect } = layout;
  return {
    transform: `translate(${String(rect.x)}px, ${String(rect.y)}px)`,
    width: rect.w,
    height: rect.h,
    zIndex: layout.z,
    // 只动 transform，大小不变（整理保留每张卡的大小）
    transition: layout.isSliding ? SLIDE_TRANSITION : undefined,
  };
}

/** 卡框上的按下、双击、右键：选中和置顶、⌃ 拖，缩略和摘要档里整张卡是一个能拖、能双击的东西。 */
interface FrameGestures {
  readonly onPointerDownCapture: (event: PointerEvent<HTMLElement>) => void;
  readonly onDoubleClickCapture: (event: MouseEvent<HTMLElement>) => void;
  readonly onContextMenu: (event: MouseEvent<HTMLElement>) => void;
}

/** 镜头飞回 100%，这张卡放得下就居中（需求 0189）。 */
function flyToActualSize(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaRef, areaSize } = environment;
  flyCamera(camera, cameraAtActualSize(card.rect, areaSize), {
    area: areaRef.current,
    size: areaSize,
  });
}

function useFrameGestures(
  card: CardState,
  layout: CardLayout,
  actions: CardActions,
): FrameGestures {
  const environment = useCanvasEnvironment();
  const startMove = useCardMove(card, actions);
  const openTabMenu = useTabMenu(card, layout.isMaximized);
  const focusCard = useUi((state) => state.focusCard);
  // 档在事件里现读：换档不让卡框重画（canvas/zoom-tier.ts）
  const isZoomedOut = (): boolean => !layout.isMaximized && environment.zoomTier.get() !== 'full';
  return {
    onPointerDownCapture: (event) => {
      // 点卡里任何地方就选中它、排到最上面（需求 0186）；按在「关闭这张卡」上只选中、不置顶：反正要关，置顶是白写一次，
      // 而且按下、松开隔没隔一帧决定置顶和关卡是一个事务还是两个
      if (isOnControl(event.target, CLOSE_CARD_BUTTON)) {
        focusCard(card.id);
      } else {
        actions.select(card.id);
      }
      if (event.button !== PRIMARY_BUTTON || !layout.isMovable) {
        return;
      }
      // ⌃ 按下归外壳：拖卡上任何地方都是挪这张卡，没拖出去是右键（需求 0188）
      if (event.ctrlKey) {
        startMove(event);
        return;
      }
      // 缩略、摘要档：按住卡上哪里都是拖整张卡，缩放把手除外（需求 0189）。不往里传：标题栏、页签不会再各开一次拖动
      if (isZoomedOut() && !isOnControl(event.target, RESIZE_HANDLE)) {
        event.stopPropagation();
        event.preventDefault();
        startMove(event);
      }
    },
    onDoubleClickCapture: (event) => {
      // 缩略、摘要档双击：飞回 100% 看清这张，不是放大它（标题栏的双击）
      if (isZoomedOut()) {
        event.stopPropagation();
        flyToActualSize(environment, card);
      }
    },
    onContextMenu: (event) => {
      // 缩略、摘要档里卡里的东西不接鼠标（摘要档连标题栏都藏了）：右键在哪都是当前页签的菜单
      if (isZoomedOut() && !event.defaultPrevented) {
        openActiveTabMenu(event, { card, openTabMenu });
      }
    },
  };
}

/** 一张卡：外壳画框、标题栏、页签条和右上角的按钮；内容区交给当前页签的组件。 */
export const CardFrame = memo(function CardFrame(props: CardFrameProps): ReactNode {
  const { card, layout } = props;
  const text = useText(messages);
  const actions = useCardActions();
  const isFocused = useUi((state) => state.focusedCardId === card.id);
  const isLifted = useDrag((state) => state.liftedCardId === card.id);
  const isMergeTarget = useDrag((state) => state.mergeTargetId === card.id);
  const gestures = useFrameGestures(card, layout, actions);
  const span = cellSpanOf(layout.rect, layout.cell);
  const frameRef = useRef<HTMLElement>(null);
  const { camera, maximizedBox, arrivals } = useCanvasEnvironment();
  const { rect } = layout;
  const maximizeFrames = useCallback(
    (): MaximizeFrames => ({ rect, camera: camera.get(), box: maximizedBox }),
    [rect, camera, maximizedBox],
  );
  useMaximizeMotion(frameRef, layout.isMaximized, maximizeFrames);
  useCardEnterMotion(frameRef, card.id, arrivals);
  return (
    <section
      ref={frameRef}
      role={CARD_ROLE}
      aria-label={text.cardMenuHeading}
      tabIndex={-1}
      className={styles.card}
      style={frameStyleOf(layout)}
      data-card-id={card.id}
      data-focused={isFocused}
      data-lifted={isLifted}
      data-merge-target={isMergeTarget}
      data-maximized={layout.isMaximized}
      data-hidden={layout.isHidden}
      data-parked={layout.isParked}
      data-movable={layout.isMovable}
      {...gestures}
    >
      <CardBox
        header={<CardHeader card={card} layout={layout} actions={actions} />}
        cells={{ cols: span.w, rows: span.h }}
        renderContent={(size) => <TabBody card={card} tabId={card.activeTabId} size={size} />}
      >
        {layout.isMaximized ? null : <CardSummary card={card} />}
      </CardBox>
      {layout.isResizable ? <ResizeHandles card={card} actions={actions} /> : null}
    </section>
  );
}, isSameCardFrame);
