import { formatMessage, type CanvasId } from '@openatelier/sdk';
import { useModelState, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import type { IslandEdge } from '../island/island-geometry.ts';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useCanvasCommands, type CanvasLook } from './canvas-actions.ts';
import { CanvasEditor } from './canvas-editor.tsx';
import type { PlacePopover } from '../island/use-island-popover.ts';

/**
 * 给一张画布起名、换图标的面板（需求 0196）。`isNew` 是刚从画布列表新建的那张：它已经叫「画布 N」，名字框空着、占位写着它，
 * Esc 或名字留空回车就还叫这个名字。改名时名字清空用「画布 N」，N 是它现在排第几个。面板开着时这张画布被删了就关掉。
 */
export function OpenCanvasEditor(props: {
  readonly canvasId: CanvasId;
  readonly isNew: boolean;
  readonly edge: IslandEdge;
  readonly place: PlacePopover;
  readonly onClose: () => void;
}): ReactNode {
  const { canvasId, isNew, onClose } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const commands = useCanvasCommands();
  const { canvases } = useModelState(runtime.canvasList);
  const position = canvases.findIndex((canvas) => canvas.id === canvasId);
  const edited = canvases[position];
  if (edited === undefined) {
    return null;
  }
  const initial: CanvasLook = isNew ? { name: '', icon: edited.icon } : edited;
  const fallbackName = isNew
    ? edited.name
    : formatMessage(text.defaultCanvasName, { n: position + 1 });
  const save = (look: CanvasLook): void => {
    onClose();
    commands.update(edited, look);
  };
  return (
    <CanvasEditor
      title={isNew ? text.newCanvas : text.editCanvasTitle}
      initial={initial}
      fallbackName={fallbackName}
      edge={props.edge}
      place={props.place}
      onSave={save}
      onClose={onClose}
    />
  );
}
