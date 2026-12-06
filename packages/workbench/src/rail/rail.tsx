import type { CanvasSummary } from '@openatelier/client-core';
import { formatMessage, type CanvasId } from '@openatelier/sdk';
import { Icon, useModelState, useText, withShortcutLabel } from '@openatelier/ui';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { messages } from '../messages.ts';
import { useSettingsState } from '../runtime-hooks.ts';
import { useShellShortcutLabel } from '../shortcuts/shell-bindings.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasCommands, type CanvasLook } from './canvas-actions.ts';
import { CanvasEditor } from './canvas-editor.tsx';
import { unusedCanvasIcon } from './canvas-icons.ts';
import { useCanvasMenu } from './canvas-menu.ts';
import styles from './rail.module.css';
import { useRailDrag, type RailDrag } from './use-rail-drag.ts';

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 打开着的画布面板：`canvasId` 为 `null` 是新建，否则是改这张画布的名字和图标。 */
interface EditorRequest {
  readonly canvasId: CanvasId | null;
  readonly anchor: Point;
}

/** 悬停提示：文字和它左边中点的位置。 */
interface Tip {
  readonly text: string;
  readonly left: number;
  readonly top: number;
}

/** 画布列表哪一头还有挡住的画布。 */
type HiddenEnds = 'none' | 'top' | 'bottom' | 'both';

interface CanvasButtonEvents {
  readonly onActivate: (canvasId: CanvasId) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>, canvasId: CanvasId) => void;
  readonly onContextMenu: (event: MouseEvent<HTMLElement>, canvas: CanvasSummary) => void;
  readonly onHover: (element: Element, label: string) => void;
  readonly onLeave: () => void;
}

const PLAIN_BUTTON = 'button';
const TOOLTIP_ROLE = 'tooltip';
const ADD_ICON = 'plus';
const SETTINGS_ICON = 'settings';
const NEW_CANVAS_KEY = 'new';
// 照 openidea 侧边栏的图标大小；「+」不是画布，画小一号
const RAIL_ICON_SIZE = 20;
const ADD_ICON_SIZE = 16;
// 面板和悬停提示离图标右边的距离，照界面稿
const SIDE_GAP_PX = 8;
const MIDPOINT_DIVISOR = 2;
// 滚动位置是小数，差不到一个像素算滚到头了
const SCROLL_END_SLACK_PX = 1;
const ADD_BUTTON_CLASS = `${styles.button} ${styles.addButton}`;
// Esc 不是能改的快捷键，直接写
const ESCAPE_LABEL = 'Esc';

function hiddenEndsOf(list: HTMLElement): HiddenEnds {
  const hasHiddenAbove = list.scrollTop > SCROLL_END_SLACK_PX;
  const hasHiddenBelow =
    list.scrollTop + list.clientHeight < list.scrollHeight - SCROLL_END_SLACK_PX;
  if (hasHiddenAbove && hasHiddenBelow) {
    return 'both';
  }
  if (hasHiddenAbove) {
    return 'top';
  }
  if (hasHiddenBelow) {
    return 'bottom';
  }
  return 'none';
}

// 画布多到要滚动时，列表哪一头还有挡住的画布，那一头就渐隐；滚动、列表变高变矮、画布增减时重算。
// 列表已经顶到最高时再加画布，列表自己的大小不变，所以还要盯着里面的按钮
function useHiddenEnds(listRef: RefObject<HTMLDivElement | null>): HiddenEnds {
  const [hiddenEnds, setHiddenEnds] = useState<HiddenEnds>('none');
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return undefined;
    }
    const update = (): void => setHiddenEnds(hiddenEndsOf(list));
    update();
    list.addEventListener('scroll', update, { passive: true });
    const resizes = new ResizeObserver(update);
    resizes.observe(list);
    const children = new MutationObserver(update);
    children.observe(list, { childList: true });
    return () => {
      list.removeEventListener('scroll', update);
      resizes.disconnect();
      children.disconnect();
    };
  }, [listRef]);
  return hiddenEnds;
}

function sideAnchorOf(element: Element): Point {
  const box = element.getBoundingClientRect();
  return { x: box.right + SIDE_GAP_PX, y: box.top };
}

function preventNativeMenu(event: MouseEvent): void {
  event.preventDefault();
}

// 图标列表能滚动，会裁掉伸出去的部分，所以提示不画在图标里，而是单独一个固定定位的元素
function useRailTip(): {
  readonly tip: Tip | null;
  readonly showTip: (element: Element, label: string) => void;
  readonly hideTip: () => void;
} {
  const [tip, setTip] = useState<Tip | null>(null);
  const showTip = (element: Element, label: string): void => {
    const box = element.getBoundingClientRect();
    const middle = box.top + box.height / MIDPOINT_DIVISOR;
    setTip({ text: label, left: box.right + SIDE_GAP_PX, top: middle });
  };
  return { tip, showTip, hideTip: () => setTip(null) };
}

function RailTip(props: { readonly tip: Tip | null }): ReactNode {
  const { tip } = props;
  if (tip === null) {
    return null;
  }
  return (
    <div role={TOOLTIP_ROLE} className={styles.tip} style={{ left: tip.left, top: tip.top }}>
      {tip.text}
    </div>
  );
}

function CanvasButton(props: {
  readonly canvas: CanvasSummary;
  readonly isActive: boolean;
  /** 设置开着，回去就是这张。 */
  readonly isBehindSettings: boolean;
  readonly isLifting: boolean;
  readonly events: CanvasButtonEvents;
}): ReactNode {
  const { canvas, events } = props;
  const text = useText(messages);
  const isHinted = useUi((state) => state.hintedCanvasIds.has(canvas.id));
  const tip = props.isBehindSettings
    ? withShortcutLabel(formatMessage(text.backToCanvas, { name: canvas.name }), ESCAPE_LABEL)
    : canvas.name;
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.button}
      data-canvas-id={canvas.id}
      data-active={props.isActive}
      data-lifting={props.isLifting}
      aria-label={canvas.name}
      aria-current={props.isActive}
      onClick={() => events.onActivate(canvas.id)}
      onPointerDown={(event) => events.onPointerDown(event, canvas.id)}
      onContextMenu={(event) => events.onContextMenu(event, canvas)}
      onPointerEnter={(event) => events.onHover(event.currentTarget, tip)}
      onPointerLeave={events.onLeave}
    >
      <Icon name={canvas.icon} size={RAIL_ICON_SIZE} />
      {isHinted ? (
        <span className={styles.hintDot} data-canvas-hint={canvas.id} title={text.canvasHasNews} />
      ) : null}
    </button>
  );
}

function CanvasList(props: {
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly drag: RailDrag | null;
  readonly events: CanvasButtonEvents;
}): ReactNode {
  const { drag } = props;
  const { runtime } = useWorkbench();
  const { canvases, activeCanvasId } = useModelState(runtime.canvasList);
  const { isOpen: isSettingsOpen } = useSettingsState();
  const hiddenEnds = useHiddenEnds(props.listRef);
  const slot = drag?.slot ?? null;
  return (
    <div ref={props.listRef} className={styles.list} data-fade={hiddenEnds}>
      {canvases.map((canvas) => (
        <CanvasButton
          key={canvas.id}
          canvas={canvas}
          isActive={canvas.id === activeCanvasId && !isSettingsOpen}
          isBehindSettings={canvas.id === activeCanvasId && isSettingsOpen}
          isLifting={drag?.canvasId === canvas.id}
          events={props.events}
        />
      ))}
      {slot === null ? null : <div className={styles.insertLine} style={{ top: slot.lineTop }} />}
    </div>
  );
}

// 新建时名字留空就用「画布 N」，N 是新画布排第几个；改名时 N 是这张画布现在排第几个
function OpenCanvasEditor(props: {
  readonly request: EditorRequest;
  readonly onClose: () => void;
}): ReactNode {
  const { request, onClose } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const commands = useCanvasCommands();
  const { canvases } = useModelState(runtime.canvasList);
  const isNew = request.canvasId === null;
  const position = isNew
    ? canvases.length
    : canvases.findIndex((canvas) => canvas.id === request.canvasId);
  const edited = isNew ? undefined : canvases[position];
  // 改名的面板开着时这张画布被删了
  if (!isNew && edited === undefined) {
    return null;
  }
  const initial: CanvasLook = edited ?? { name: '', icon: unusedCanvasIcon(canvases) };
  const save = (look: CanvasLook): void => {
    onClose();
    if (edited === undefined) {
      commands.create(look);
      return;
    }
    commands.update(edited, look);
  };
  return (
    <CanvasEditor
      title={isNew ? text.newCanvas : text.editCanvasTitle}
      initial={initial}
      fallbackName={formatMessage(text.defaultCanvasName, { n: position + 1 })}
      anchor={request.anchor}
      onSave={save}
      onClose={onClose}
    />
  );
}

/** 打开设置，再点一次回到画布（需求 0048）。 */
function SettingsButton(props: {
  readonly onHover: (element: Element, label: string) => void;
  readonly onLeave: () => void;
}): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const { isOpen } = useSettingsState();
  const tip = withShortcutLabel(text.settings, useShellShortcutLabel('openSettings'));
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.button}
      data-active={isOpen}
      aria-label={text.settings}
      aria-current={isOpen}
      onClick={() => {
        props.onLeave();
        runtime.settings.toggle();
      }}
      onPointerEnter={(event) => props.onHover(event.currentTarget, tip)}
      onPointerLeave={props.onLeave}
    >
      <Icon name={SETTINGS_ICON} size={RAIL_ICON_SIZE} />
    </button>
  );
}

/** 左边的窄条：每个图标一张画布，紧跟着新建画布的虚线空位，最底下是设置。 */
export function Rail(props: { readonly className?: string | undefined }): ReactNode {
  const text = useText(messages);
  const commands = useCanvasCommands();
  const listRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<EditorRequest | null>(null);
  const { tip, showTip, hideTip } = useRailTip();
  const { drag, startDrag } = useRailDrag(listRef, commands.move);
  const closeEditor = useCallback(() => setEditor(null), []);
  const openEditor = (canvasId: CanvasId | null, anchorElement: Element): void => {
    hideTip();
    setEditor({ canvasId, anchor: sideAnchorOf(anchorElement) });
  };
  const openCanvasMenu = useCanvasMenu(openEditor);
  const events: CanvasButtonEvents = {
    onActivate: commands.activate,
    onPointerDown: startDrag,
    onContextMenu: (event, canvas) => {
      hideTip();
      openCanvasMenu(event, canvas);
    },
    onHover: showTip,
    onLeave: hideTip,
  };
  const railClassName =
    props.className === undefined ? styles.rail : `${styles.rail} ${props.className}`;
  return (
    <>
      <nav className={railClassName} aria-label={text.railLabel} onContextMenu={preventNativeMenu}>
        <CanvasList listRef={listRef} drag={drag} events={events} />
        <button
          type={PLAIN_BUTTON}
          className={ADD_BUTTON_CLASS}
          aria-label={text.newCanvas}
          aria-expanded={editor?.canvasId === null}
          onClick={(event) => openEditor(null, event.currentTarget)}
          onPointerEnter={(event) => showTip(event.currentTarget, text.newCanvas)}
          onPointerLeave={hideTip}
        >
          <Icon name={ADD_ICON} size={ADD_ICON_SIZE} />
        </button>
        <span className={styles.spacer} />
        <SettingsButton onHover={showTip} onLeave={hideTip} />
        <RailTip tip={drag === null ? tip : null} />
      </nav>
      {editor === null ? null : (
        <OpenCanvasEditor
          key={editor.canvasId ?? NEW_CANVAS_KEY}
          request={editor}
          onClose={closeEditor}
        />
      )}
    </>
  );
}
