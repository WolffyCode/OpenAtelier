import { Icon, joinClassNames, useModelState } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useWorkbench } from '../workbench-context.ts';
import styles from './titlebar.module.css';

// 小方块 20 像素，里面的图标照效果稿 13 像素
const TILE_ICON_SIZE = 13;

/**
 * 顶栏：整条是拖动窗口的区域，左边是当前画布的图标和名字，一张画布都没有时空着。
 * 画布只在左边窄条里切换，这里不弹下拉列表（需求 0012）。
 */
export function Titlebar(props: { readonly className?: string | undefined }): ReactNode {
  const { runtime } = useWorkbench();
  const { canvases, activeCanvasId } = useModelState(runtime.canvasList);
  const activeCanvas = canvases.find((canvas) => canvas.id === activeCanvasId);
  return (
    <header className={joinClassNames(styles.titlebar, props.className)}>
      {activeCanvas === undefined ? null : (
        <span className={styles.canvasTitle} data-canvas-title={activeCanvas.id}>
          <span className={styles.tile}>
            <Icon name={activeCanvas.icon} size={TILE_ICON_SIZE} />
          </span>
          <span className={styles.canvasName}>{activeCanvas.name}</span>
        </span>
      )}
    </header>
  );
}
