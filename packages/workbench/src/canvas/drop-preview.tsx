import type { ReactNode } from 'react';
import styles from './canvas.module.css';
import type { GridStatus } from './card-layers.ts';
import { useCanvasEnvironment } from './canvas-environment.ts';
import { useDrag } from './drag-store.ts';
import { rectToPixels } from './grid-geometry.ts';

/** 拖动时落点的预览框：画出卡片会落到哪几格。 */
export function DropPreview(props: { readonly layer: GridStatus }): ReactNode {
  const preview = useDrag((state) => state.preview);
  const { metrics } = useCanvasEnvironment();
  if (preview === null || preview.layer !== props.layer) {
    return null;
  }
  return (
    <div
      className={styles.preview}
      style={rectToPixels(preview.rect, metrics)}
      data-drop-preview={props.layer}
      data-blocked={preview.isBlocked}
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
