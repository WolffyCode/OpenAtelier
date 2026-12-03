import type { ReactNode } from 'react';
import styles from './canvas.module.css';
import { useCanvasEnvironment } from './canvas-environment.ts';
import { useDrag } from './drag-store.ts';
import { rectToPixels } from './grid-geometry.ts';

/** 拖动时落点的预览框：放得下是绿色虚线，放不下是红色。 */
export function DropPreview(props: { readonly isPinnedZone: boolean }): ReactNode {
  const preview = useDrag((state) => state.preview);
  const { metrics } = useCanvasEnvironment();
  if (preview === null || preview.isPinnedZone !== props.isPinnedZone) {
    return null;
  }
  return (
    <div
      className={styles.preview}
      data-valid={preview.isValid}
      style={rectToPixels(preview.rect, metrics)}
    />
  );
}

/** 拖页签时跟着指针走的小标签。 */
export function DragGhost(): ReactNode {
  const ghost = useDrag((state) => state.ghost);
  if (ghost === null) {
    return null;
  }
  return (
    <div className={styles.ghost} style={{ left: ghost.x, top: ghost.y }}>
      {ghost.label}
    </div>
  );
}
