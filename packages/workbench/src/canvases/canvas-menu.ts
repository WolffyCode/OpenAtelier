import type { CanvasSummary } from '@openatelier/client-core';
import { formatMessage, type CanvasId } from '@openatelier/sdk';
import { useText, overlaysContract, type MenuEntry, type MenuRequest } from '@openatelier/ui';
import { canvasMessages } from '../canvas/canvas-messages.ts';
import { useCanvasDeletion } from './canvas-actions.ts';
import { useShellService } from '../shell-service.ts';

interface CanvasMenuInput {
  readonly canvas: CanvasSummary;
  readonly anchor: { readonly x: number; readonly y: number };
  /** 被右键的那一行（或者点开菜单的「⋯」）：菜单开着时描一圈线。 */
  readonly target: HTMLElement;
  readonly text: ReturnType<typeof canvasMessages.pick>;
  readonly cardCount: number;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

// 删除那一项右边写画布上有几张卡；不弹确认，删完能撤销（需求 0196）
function deleteEntryOf(input: CanvasMenuInput): MenuEntry {
  const { text, cardCount } = input;
  return {
    kind: 'item',
    id: 'delete',
    icon: 'trash',
    label: text.deleteCanvas,
    hint:
      cardCount > 0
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
        icon: 'palette',
        label: text.changeIcon,
        onSelect: input.onEdit,
      },
      { kind: 'separator' },
      deleteEntryOf(input),
    ],
  };
}

/** 打开画布菜单：在哪弹出、对着哪个元素、是哪张画布。 */
interface CanvasMenuOpening {
  readonly canvas: CanvasSummary;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly target: HTMLElement;
}

/**
 * 画布列表一行的菜单（右键那一行，或者点行尾的「⋯」）：改名、换图标、删除画布。`openEditor` 打开起名换图标的面板。
 */
export function useCanvasMenu(
  openEditor: (canvasId: CanvasId) => void,
): (opening: CanvasMenuOpening) => void {
  const text = useText(canvasMessages);
  const { openMenu } = useShellService(overlaysContract);
  const deletion = useCanvasDeletion();
  return ({ canvas, anchor, target }) => {
    const menu = canvasMenuOf({
      canvas,
      anchor,
      target,
      text,
      cardCount: deletion.cardCountOf(canvas.id),
      onEdit: () => openEditor(canvas.id),
      onDelete: () => deletion.deleteCanvas(canvas),
    });
    openMenu(menu);
  };
}
