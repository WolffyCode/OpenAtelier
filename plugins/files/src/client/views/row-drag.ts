// 在树里拖动（需求 0083）：按住一行挪过 4 像素开始拖；拖到文件夹上（文件上算它所在的文件夹，最后一行下面算根文件夹）松手是挪，
// 按住 ⌥ 是拷；不能拖进自己里面；停在收起的文件夹上 0.7 秒自动展开；拖到上下边缘自动滚；Esc 不拖了。
// 用指针事件自己做，不用浏览器的拖放：WebKit 的拖放跟 Mac 客户端拖文件进来那一套搅在一起
import type { FileItem } from '@openatelier/sdk';
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { TreeRow } from '../models/tree-rows.ts';
import { selectedEntryPaths, type FileTreeState } from '../models/tree-state.ts';
import { canDropInto, itemsOf } from '../models/tree-targets.ts';
import { ROW_HEIGHT } from '../models/visible-range.ts';
import type { FileTreeHandle } from './tree-list.tsx';

/** 拖着的样子：拖的几项、放进第几行那个文件夹（`-1` 是根文件夹）、能不能放、是不是拷、指针在列表里的位置。 */
export interface DragView {
  readonly items: readonly FileItem[];
  readonly targetIndex: number;
  readonly isAllowed: boolean;
  readonly isCopy: boolean;
  readonly point: { readonly x: number; readonly y: number };
}

interface Pressed {
  readonly row: TreeRow;
  readonly startX: number;
  readonly startY: number;
}

const NOT_FOUND = -1;
const DRAG_THRESHOLD_PX = 4;
const MAIN_BUTTON = 0;
const HOVER_EXPAND_MS = 700;
const EDGE_PX = 24;
const SCROLL_STEP_PX = 6;
const ESCAPE = 'Escape';

/** 卡片在画布上缩放时，屏幕上的像素比列表里的像素：按列表实际画出来的高度算。 */
function scaleOf(element: HTMLElement): number {
  const height = element.offsetHeight;
  return height === 0 ? 1 : element.getBoundingClientRect().height / height;
}

/** 指针下面是哪个文件夹：文件夹那一行就是它，文件（还有名字框、读失败那一行）是它所在的文件夹，最后一行下面是根文件夹。 */
function targetIndexAt(scroller: HTMLElement, rows: readonly TreeRow[], clientY: number): number {
  const rect = scroller.getBoundingClientRect();
  const offsetY = (clientY - rect.top) / scaleOf(scroller) + scroller.scrollTop;
  const row = rows[Math.floor(offsetY / ROW_HEIGHT)];
  if (row === undefined) {
    return NOT_FOUND;
  }
  return row.kind === 'entry' && row.isFolder ? rows.indexOf(row) : row.parentIndex;
}

// 拖的是哪几项：按住的行选中着就拖整个选中，没选中就只拖它（选中不变，照 VS Code）
function draggedItems(state: FileTreeState, row: TreeRow): FileItem[] {
  const paths = state.selection.selected.has(row.key) ? selectedEntryPaths(state) : [row.key];
  return itemsOf(state, paths);
}

function viewAt(
  state: FileTreeState,
  scroller: HTMLElement,
  pointer: { readonly items: readonly FileItem[]; readonly event: MouseEvent },
): DragView {
  const { items, event } = pointer;
  const targetIndex = targetIndexAt(scroller, state.rows, event.clientY);
  const isCopy = event.altKey;
  const area = scroller.getBoundingClientRect();
  const scale = scaleOf(scroller);
  return {
    items,
    targetIndex,
    isAllowed: canDropInto(state, { items, isCopy }, targetIndex),
    isCopy,
    point: { x: (event.clientX - area.left) / scale, y: (event.clientY - area.top) / scale },
  };
}

// 停在收起的文件夹上一会儿就展开它
function useHoverExpand(model: FileTreeHandle, state: FileTreeState, drag: DragView | null): void {
  const target = drag === null ? undefined : state.rows[drag.targetIndex];
  const collapsedFolder =
    target?.kind === 'entry' && target.isFolder && !target.isExpanded ? target.key : null;
  useEffect(() => {
    if (collapsedFolder === null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      void model.dispatch('setExpanded', { path: collapsedFolder, isExpanded: true });
    }, HOVER_EXPAND_MS);
    return () => clearTimeout(timer);
  }, [model, collapsedFolder]);
}

// 指针在上下边缘时一帧一帧往那边滚
function edgeScrollOf(scroller: HTMLElement, clientY: number): number {
  const rect = scroller.getBoundingClientRect();
  if (clientY < rect.top + EDGE_PX) {
    return -SCROLL_STEP_PX;
  }
  return clientY > rect.bottom - EDGE_PX ? SCROLL_STEP_PX : 0;
}

/**
 * 树里拖动：给行的 `onPointerDown`，拖着时的样子（画放进哪个文件夹、跟着指针的标签），和松手后要不要吞掉那一下点击
 * （拖完不算点了这一行）。
 */
export function useRowDrag(
  model: FileTreeHandle,
  state: FileTreeState,
  list: { readonly scrollerRef: RefObject<HTMLElement | null>; readonly copyWord: string },
): {
  readonly drag: DragView | null;
  readonly onPointerDown: (event: PointerEvent<HTMLElement>, row: TreeRow) => void;
  readonly shouldSwallowClick: () => boolean;
} {
  const { scrollerRef, copyWord } = list;
  const [drag, setDrag] = useState<DragView | null>(null);
  const stateRef = useRef(state);
  const hasDraggedRef = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);
  // 拖的时候盘上变了、展开了文件夹，放下时按最新的行算
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useHoverExpand(model, state, drag);
  useEffect(() => () => stopRef.current?.(), []);
  const onPointerDown = (event: PointerEvent<HTMLElement>, row: TreeRow): void => {
    const scroller = scrollerRef.current;
    const isNameBox = event.target instanceof HTMLInputElement;
    if (event.button !== MAIN_BUTTON || row.kind !== 'entry' || scroller === null || isNameBox) {
      return;
    }
    hasDraggedRef.current = false;
    stopRef.current?.();
    stopRef.current = followPointer({
      pressed: { row, startX: event.clientX, startY: event.clientY },
      scroller,
      read: () => stateRef.current,
      show: (view) => {
        hasDraggedRef.current ||= view !== null;
        setDrag(view);
      },
      drop: (view) => {
        const latest = stateRef.current;
        const target = latest.rows[view.targetIndex]?.key ?? latest.folder?.path;
        if (target !== undefined) {
          const paths = view.items.map((item) => item.path);
          void model.dispatch('dropItems', { paths, target, isCopy: view.isCopy, copyWord });
        }
      },
    });
  };
  return {
    drag,
    onPointerDown,
    shouldSwallowClick: () => {
      const hasDragged = hasDraggedRef.current;
      hasDraggedRef.current = false;
      return hasDragged;
    },
  };
}

/** 按下以后跟着指针：挪够了开始拖，松手放下，Esc 不拖了。返回停止跟的函数。 */
function followPointer(follow: {
  readonly pressed: Pressed;
  readonly scroller: HTMLElement;
  readonly read: () => FileTreeState;
  readonly show: (view: DragView | null) => void;
  readonly drop: (view: DragView) => void;
}): () => void {
  const { pressed, scroller, read, show } = follow;
  let items: readonly FileItem[] | null = null;
  let last: MouseEvent | null = null;
  let frame = 0;
  const update = (event: MouseEvent): void => {
    last = event;
    if (items === null) {
      const distance = Math.hypot(event.clientX - pressed.startX, event.clientY - pressed.startY);
      if (distance < DRAG_THRESHOLD_PX) {
        return;
      }
      items = draggedItems(read(), pressed.row);
    }
    show(viewAt(read(), scroller, { items, event }));
  };
  const scrollAtEdge = (): void => {
    const step = last === null || items === null ? 0 : edgeScrollOf(scroller, last.clientY);
    if (step !== 0 && last !== null) {
      scroller.scrollTop += step;
      update(last);
    }
    frame = requestAnimationFrame(scrollAtEdge);
  };
  const stop = (): void => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', update);
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('keydown', cancelOnEscape, true);
    show(null);
  };
  const release = (event: MouseEvent): void => {
    if (items !== null) {
      const view = viewAt(read(), scroller, { items, event });
      if (view.isAllowed) {
        follow.drop(view);
      }
    }
    stop();
  };
  const cancelOnEscape = (event: KeyboardEvent): void => {
    if (event.key === ESCAPE && items !== null) {
      event.preventDefault();
      stop();
    }
  };
  window.addEventListener('pointermove', update);
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('keydown', cancelOnEscape, true);
  frame = requestAnimationFrame(scrollAtEdge);
  return stop;
}
