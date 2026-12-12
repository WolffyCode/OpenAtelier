import type { CanvasSummary } from '@openatelier/client-core';
import {
  formatMessage,
  SHELL_SHORTCUT_OWNER,
  type CanvasId,
  type WindowEdge,
} from '@openatelier/sdk';
import {
  Icon,
  type PlaceMenu,
  useModelState,
  usePlacedPopover,
  useShrinkIntoEdge,
  useText,
  overlaysContract,
  useCommandKeyLabeler,
} from '@openatelier/ui';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { CANVAS_SWITCH_SHORTCUTS } from '../canvas/canvas-switch.ts';
import { useCanvasUi } from '../canvas/canvas-ui-store.ts';
import { useCanvasCommands, useCanvasDeletion } from './canvas-actions.ts';
import { unusedCanvasIcon } from './canvas-icons.ts';
import styles from './canvas-list.module.css';
import { useCanvasMenu } from './canvas-menu.ts';
import { CanvasTile } from './canvas-tile.tsx';
import { useCanvasListDrag, type CanvasListDrag } from './use-canvas-list-drag.ts';
import { useCanvasRuntime } from '../canvas/canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';
import { CANVAS_COMMANDS } from '../canvas/canvas-commands.ts';

const DIALOG_ROLE = 'dialog';
const MENU_SELECTOR = '[role="menu"]';
const PLAIN_BUTTON = 'button';
const MORE_ICON = 'more';
const MORE_ICON_SIZE = 14;
const ADD_ICON = 'plus';
const ADD_ICON_SIZE = 14;
// 点「⋯」弹出的菜单在按钮下面隔这么多
const MORE_MENU_GAP = 4;
// ⌘1…⌘8 是前八张；⌘9 是最后一张（需求 0198）
const POSITION_KEYS = CANVAS_SWITCH_SHORTCUTS.length - 1;

/** {@link CanvasList} 的参数。 */
export interface CanvasListProps {
  /** 浮岛贴着的那条边：列表从那一侧长出来。 */
  readonly edge: WindowEdge;
  readonly place: PlaceMenu;
  /** 点开列表的那个按钮：在它上面按下不算点在列表外面，由它自己开关。 */
  readonly openerRef: RefObject<HTMLElement | null>;
  /** 正在收起：播完缩回浮岛的动画就调 `onExited`。 */
  readonly isClosing: boolean;
  readonly onClose: () => void;
  readonly onExited: () => void;
  /** 打开起名、换图标的面板；`isNew` 是刚从列表底下新建的那张。 */
  readonly onEdit: (canvasId: CanvasId, isNew: boolean) => void;
}

/** 一行右边那个切过去的键：前八张是 ⌘1…⌘8，九张以上的最后一张是 ⌘9；用户设成「不用」了没有。 */
function useSwitchKeyLabels(count: number): (index: number) => string | undefined {
  const labelOf = useCommandKeyLabeler();
  return (index) => {
    const isLastBeyondPositions = index >= POSITION_KEYS && index === count - 1;
    const shortcut = isLastBeyondPositions
      ? CANVAS_SWITCH_SHORTCUTS[POSITION_KEYS]
      : CANVAS_SWITCH_SHORTCUTS[index];
    if (shortcut === undefined || (index >= POSITION_KEYS && !isLastBeyondPositions)) {
      return undefined;
    }
    return labelOf(SHELL_SHORTCUT_OWNER, shortcut, CANVAS_COMMANDS[shortcut].keys);
  };
}

/** 一行：图标方块、名字、提示点、几张卡、切过去的键；悬停时键换成「⋯」。 */
function CanvasRow(props: {
  readonly canvas: CanvasSummary;
  readonly isCurrent: boolean;
  readonly isLifting: boolean;
  readonly cardCount: number;
  readonly keyLabel: string | undefined;
  readonly events: CanvasRowEvents;
}): ReactNode {
  const { canvas, events } = props;
  const text = useText(canvasMessages);
  const isHinted = useCanvasUi((state) => state.hintedCanvasIds.has(canvas.id));
  return (
    <div
      className={styles.row}
      data-canvas-id={canvas.id}
      data-current={props.isCurrent}
      data-lifting={props.isLifting}
      onContextMenu={(event) => {
        event.preventDefault();
        events.onMenu(canvas, { x: event.clientX, y: event.clientY }, event.currentTarget);
      }}
    >
      <button
        type={PLAIN_BUTTON}
        className={styles.rowMain}
        aria-label={canvas.name}
        aria-current={props.isCurrent}
        onClick={() => events.onActivate(canvas.id)}
        onPointerDown={(event) => events.onPointerDown(event, canvas.id)}
      >
        <CanvasTile icon={canvas.icon} isCurrent={props.isCurrent} />
        <span className={styles.name}>{canvas.name}</span>
        {isHinted ? (
          <span
            className={styles.hintDot}
            data-canvas-hint={canvas.id}
            title={text.canvasHasNews}
          />
        ) : null}
        <span className={styles.count}>
          {formatMessage(text.canvasRowCards, { count: props.cardCount })}
        </span>
        <span className={styles.key}>{props.keyLabel}</span>
      </button>
      <RowMoreButton canvas={canvas} onMenu={events.onMenu} />
    </div>
  );
}

/** 行尾的「⋯」：平时藏着、悬停那一行才出来，点了在它下面弹出这一行的菜单。 */
function RowMoreButton(props: {
  readonly canvas: CanvasSummary;
  readonly onMenu: CanvasRowEvents['onMenu'];
}): ReactNode {
  const text = useText(canvasMessages);
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.more}
      aria-label={text.canvasRowMore}
      title={text.canvasRowMore}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        props.onMenu(
          props.canvas,
          { x: box.left, y: box.bottom + MORE_MENU_GAP },
          event.currentTarget,
        );
      }}
    >
      <Icon name={MORE_ICON} size={MORE_ICON_SIZE} />
    </button>
  );
}

interface CanvasRowEvents {
  readonly onActivate: (canvasId: CanvasId) => void;
  readonly onPointerDown: CanvasListDragStart;
  readonly onMenu: (
    canvas: CanvasSummary,
    anchor: { readonly x: number; readonly y: number },
    target: HTMLElement,
  ) => void;
}

type CanvasListDragStart = ReturnType<typeof useCanvasListDrag>['startDrag'];

/**
 * 在列表外面按下、按 Esc 就收起；从列表弹出的菜单、点开列表的按钮不算外面。菜单开着时 Esc 先关菜单。
 */
function useDismissList(
  listRef: RefObject<HTMLElement | null>,
  openerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  const overlays = useShellService(overlaysContract);
  useEffect(() => {
    const isInside = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) {
        return false;
      }
      const isInMenu = target instanceof Element && target.closest(MENU_SELECTOR) !== null;
      return (
        listRef.current?.contains(target) === true ||
        openerRef.current?.contains(target) === true ||
        isInMenu
      );
    };
    const handlePointerDown = (event: PointerEvent): void => {
      if (!isInside(event.target)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && overlays.currentMenu() === null) {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [listRef, openerRef, onClose, overlays]);
}

/**
 * 画布列表（需求 0196，取代左侧图标栏）：从浮岛的画布按钮弹出。点一行切过去、列表收起；上下拖排顺序；右键一行或点行尾的「⋯」
 * 出改名、换图标、删除；底下「新建画布」建「画布 N」并切过去，接着弹出起名的面板。Esc 或点别处收起。
 */
export function CanvasList(props: CanvasListProps): ReactNode {
  const { onClose, onEdit } = props;
  const runtime = useCanvasRuntime();
  const text = useText(canvasMessages);
  const commands = useCanvasCommands();
  const { canvases, activeCanvasId } = useModelState(runtime.canvasList);
  const listRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const { drag, startDrag } = useCanvasListDrag(rowsRef, commands.move);
  const openCanvasMenu = useCanvasMenu((canvasId) => onEdit(canvasId, false));
  const { cardCountOf } = useCanvasDeletion();
  const keyLabelOf = useSwitchKeyLabels(canvases.length);
  const position = usePlacedPopover(listRef, props);
  useShrinkIntoEdge(listRef, props);
  useDismissList(listRef, props.openerRef, onClose);
  const events: CanvasRowEvents = {
    onActivate: (canvasId) => {
      commands.activate(canvasId);
      onClose();
    },
    onPointerDown: startDrag,
    onMenu: (canvas, anchor, target) => openCanvasMenu({ canvas, anchor, target }),
  };
  const createCanvas = (): void => {
    const name = formatMessage(text.defaultCanvasName, { n: canvases.length + 1 });
    commands.create({ name, icon: unusedCanvasIcon(canvases) }, (canvasId) =>
      onEdit(canvasId, true),
    );
  };
  return (
    <div
      ref={listRef}
      role={DIALOG_ROLE}
      aria-label={text.canvasListLabel}
      className={styles.list}
      style={position}
      data-island-edge={props.edge}
    >
      <CanvasRows rowsRef={rowsRef} drag={drag}>
        {canvases.map((canvas, index) => (
          <CanvasRow
            key={canvas.id}
            canvas={canvas}
            isCurrent={canvas.id === activeCanvasId}
            isLifting={drag?.canvasId === canvas.id}
            cardCount={cardCountOf(canvas.id)}
            keyLabel={keyLabelOf(index)}
            events={events}
          />
        ))}
      </CanvasRows>
      {canvases.length > 0 ? <div className={styles.separator} /> : null}
      <button type={PLAIN_BUTTON} className={styles.newCanvas} onClick={createCanvas}>
        <Icon name={ADD_ICON} size={ADD_ICON_SIZE} />
        <span>{text.newCanvas}</span>
      </button>
    </div>
  );
}

function CanvasRows(props: {
  readonly rowsRef: RefObject<HTMLDivElement | null>;
  readonly drag: CanvasListDrag | null;
  readonly children: ReactNode;
}): ReactNode {
  const slot = props.drag?.slot ?? null;
  return (
    <div ref={props.rowsRef} className={styles.rows}>
      {props.children}
      {slot === null ? null : <div className={styles.insertLine} style={{ top: slot.lineTop }} />}
    </div>
  );
}
