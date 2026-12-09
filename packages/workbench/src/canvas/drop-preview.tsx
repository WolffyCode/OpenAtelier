import type { ReactNode } from 'react';
import styles from './canvas.module.css';
import { ghostTransformOf, previewTransformOf, useDrag } from './drag-store.ts';

/** 页签拖到空处要变成新卡时，新卡会在的地方：画在世界层里，按世界坐标摆（需求 0186）。 */
export function NewCardPreview(): ReactNode {
  const preview = useDrag((state) => state.newCardPreview);
  const previewRef = useDrag((state) => state.previewRef);
  if (preview === null) {
    return null;
  }
  return (
    <div
      ref={(element) => {
        previewRef.current = element;
        return () => {
          previewRef.current = null;
        };
      }}
      className={styles.preview}
      style={{ transform: previewTransformOf(preview), width: preview.w, height: preview.h }}
      data-drop-preview
    />
  );
}

/** 拖页签时、卡要并进别的卡时跟着指针走的小标签；位置由拖动直接改 DOM（drag-store.ts 的 `moveGhost`）。 */
export function DragGhost(): ReactNode {
  const ghost = useDrag((state) => state.ghost);
  const ghostRef = useDrag((state) => state.ghostRef);
  if (ghost === null) {
    return null;
  }
  return (
    <div
      ref={(element) => {
        ghostRef.current = element;
        return () => {
          ghostRef.current = null;
        };
      }}
      className={styles.ghost}
      style={{ transform: ghostTransformOf(ghost.x, ghost.y) }}
      data-drag-ghost
    >
      <span>{ghost.label}</span>
      {ghost.hint === undefined ? null : <span className={styles.ghostHint}>{ghost.hint}</span>}
    </div>
  );
}
