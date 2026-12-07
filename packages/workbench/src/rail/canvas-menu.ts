import type { CanvasSummary } from '@openatelier/client-core';
import { formatMessage, type CanvasId } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import type { MouseEvent } from 'react';
import { messages } from '../messages.ts';
import { useUi, type MenuEntry, type MenuRequest } from '../ui-store.ts';
import { useCanvasDeletion } from './canvas-actions.ts';

interface CanvasMenuInput {
  readonly canvas: CanvasSummary;
  readonly anchor: { readonly x: number; readonly y: number };
  /** 被右键的那个画布图标：菜单开着时描一圈线。 */
  readonly target: HTMLElement;
  readonly text: ReturnType<typeof messages.pick>;
  readonly cardCount: number;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

// 删除那一项右边写画布上有几张卡；有卡时删之前要确认，名字后面带「…」
function deleteEntryOf(input: CanvasMenuInput): MenuEntry {
  const { text, cardCount } = input;
  const isConfirming = cardCount > 0;
  return {
    kind: 'item',
    id: 'delete',
    icon: 'trash-2',
    label: isConfirming ? text.deleteCanvasConfirming : text.deleteCanvas,
    hint: isConfirming
      ? formatMessage(text.canvasCardsMeta, { count: cardCount })
      : text.emptyCanvasMeta,
    isDanger: true,
    onSelect: input.onDelete,
  };
}

// 改名、换图标打开的是同一个面板，界面稿里就是两个入口
function canvasMenuOf(input: CanvasMenuInput): MenuRequest {
  const { canvas, text } = input;
  return {
    anchor: input.anchor,
    label: formatMessage(text.canvasMenuHeading, { name: canvas.name }),
    target: input.target,
    entries: [
      { kind: 'item', id: 'rename', icon: 'pencil', label: text.rename, onSelect: input.onEdit },
      {
        kind: 'item',
        id: 'change-icon',
        icon: 'shapes',
        label: text.changeIcon,
        onSelect: input.onEdit,
      },
      { kind: 'separator' },
      deleteEntryOf(input),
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
      target: button,
      text,
      cardCount: deletion.cardCountOf(canvas.id),
      onEdit: () => openEditor(canvas.id, button),
      onDelete: () => deletion.requestDelete(canvas),
    });
    openMenu(menu);
  };
}
