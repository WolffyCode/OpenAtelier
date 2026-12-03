import type { CanvasSummary } from '@openatelier/client-core';
import { formatMessage, type CanvasId } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import type { MouseEvent } from 'react';
import { messages } from '../messages.ts';
import { useUi, type MenuRequest } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasDeletion } from './canvas-actions.ts';

interface CanvasMenuInput {
  readonly canvas: CanvasSummary;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly text: ReturnType<typeof messages.pick>;
  readonly isOnlyCanvas: boolean;
  readonly cardCount: number;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

function deleteMetaOf(input: CanvasMenuInput): string {
  const { text, cardCount } = input;
  if (input.isOnlyCanvas) {
    return text.keepOneCanvas;
  }
  if (cardCount === 0) {
    return text.emptyCanvasMeta;
  }
  return formatMessage(text.canvasCardsMeta, { count: cardCount });
}

// 改名、换图标打开的是同一个面板，界面稿里就是两个入口
function canvasMenuOf(input: CanvasMenuInput): MenuRequest {
  const { canvas, text } = input;
  const heading = formatMessage(text.canvasMenuHeading, { name: canvas.name });
  return {
    anchor: input.anchor,
    label: heading,
    entries: [
      { kind: 'heading', label: heading },
      { kind: 'item', id: 'rename', icon: 'pencil', label: text.rename, onSelect: input.onEdit },
      {
        kind: 'item',
        id: 'change-icon',
        icon: 'shapes',
        label: text.changeIcon,
        onSelect: input.onEdit,
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'delete',
        icon: 'trash-2',
        label: text.deleteCanvas,
        meta: deleteMetaOf(input),
        isDisabled: input.isOnlyCanvas,
        onSelect: input.onDelete,
      },
    ],
  };
}

/**
 * 右键画布图标弹出的菜单：改名、换图标、删除画布。
 * `openEditor` 打开画布面板，贴在被右键的那个图标旁边。
 */
export function useCanvasMenu(
  openEditor: (canvasId: CanvasId, anchorElement: Element) => void,
): (event: MouseEvent<HTMLElement>, canvas: CanvasSummary) => void {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const openMenu = useUi((state) => state.openMenu);
  const deletion = useCanvasDeletion();
  return (event, canvas) => {
    event.preventDefault();
    // React 的事件对象在回调结束后就不能再读 currentTarget，先记下图标本身
    const button = event.currentTarget;
    const menu = canvasMenuOf({
      canvas,
      anchor: { x: event.clientX, y: event.clientY },
      text,
      isOnlyCanvas: runtime.canvasList.getState().canvases.length <= 1,
      cardCount: deletion.cardCountOf(canvas.id),
      onEdit: () => openEditor(canvas.id, button),
      onDelete: () => deletion.requestDelete(canvas),
    });
    openMenu(menu);
  };
}
