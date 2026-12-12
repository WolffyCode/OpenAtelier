import { formatMessage } from '@openatelier/sdk';
import { Button, useModelState, useText, type ButtonVariant } from '@openatelier/ui';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { canvasMessages } from './canvas-messages.ts';
import { useCanvasCommands } from '../canvases/canvas-actions.ts';
import { CANVAS_ICONS } from '../canvases/canvas-icons.ts';
import styles from './canvas.module.css';
import { CanvasView } from './canvas-view.tsx';
import { useCanvasRuntime } from './canvas-runtime.ts';

const PRIMARY_VARIANT: ButtonVariant = 'primary';
const REGION_ROLE = 'region';
const FIRST_POSITION = 1;

/** 一张画布都没有时的画布区：一句提示和「新建画布」按钮，按钮直接建「画布 1」并切过去。 */
function NoCanvases(props: { readonly className?: string | undefined }): ReactNode {
  const text = useText(canvasMessages);
  const commands = useCanvasCommands();
  const createFirstCanvas = (): void => {
    const name = formatMessage(text.defaultCanvasName, { n: FIRST_POSITION });
    commands.create({ name, icon: CANVAS_ICONS[0] });
  };
  return (
    <div role={REGION_ROLE} aria-label={text.canvasArea} className={props.className}>
      <div className={styles.noCanvases}>
        <span>{text.noCanvasesHint}</span>
        <Button variant={PRIMARY_VARIANT} onClick={createFirstCanvas}>
          {text.newCanvas}
        </Button>
      </div>
    </div>
  );
}

/**
 * 当前画布：切画布时整个换掉，各画布的镜头由各自的模型记着。画布区带上外壳给的位置；卡数、缩放比例这些画进浮岛（需求 0195）。
 */
export function ActiveCanvas(props: { readonly areaClassName: string | undefined }): ReactNode {
  const runtime = useCanvasRuntime();
  const { activeCanvasId } = useModelState(runtime.canvasList);
  const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
  const canvas = useSyncExternalStore(subscribe, () =>
    activeCanvasId === null ? undefined : runtime.canvas(activeCanvasId),
  );
  if (activeCanvasId === null) {
    return <NoCanvases className={props.areaClassName} />;
  }
  if (canvas === undefined) {
    return <div className={props.areaClassName} />;
  }
  return (
    <CanvasView
      key={activeCanvasId}
      canvasId={activeCanvasId}
      canvas={canvas}
      areaClassName={props.areaClassName}
    />
  );
}
