import { useModelState } from '@openatelier/ui';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { useWorkbench } from '../workbench-context.ts';
import { CanvasView } from './canvas-view.tsx';

/** 当前画布：切画布时整个换掉，各画布的滚动位置由各自的模型记着。 */
export function ActiveCanvas(props: { readonly className?: string | undefined }): ReactNode {
  const { runtime } = useWorkbench();
  const { activeCanvasId } = useModelState(runtime.canvasList);
  const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
  const canvas = useSyncExternalStore(subscribe, () => runtime.canvas(activeCanvasId));
  if (canvas === undefined) {
    return <div className={props.className} />;
  }
  return (
    <CanvasView
      key={activeCanvasId}
      canvasId={activeCanvasId}
      canvas={canvas}
      className={props.className}
    />
  );
}
