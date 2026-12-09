import type { ReactNode } from 'react';
import styles from './canvas.module.css';
import { useDrag } from './drag-store.ts';

/** 页签拖到空处要变成新卡时，新卡会在的地方：画在世界层里，按世界坐标摆（需求 0186）。 */
export function NewCardPreview(): ReactNode {
  const preview = useDrag((state) => state.newCardPreview);
  if (preview === null) {
    return null;
  }
  return (
    <div
      className={styles.preview}
      style={{ left: preview.x, top: preview.y, width: preview.w, height: preview.h }}
      data-drop-preview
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
