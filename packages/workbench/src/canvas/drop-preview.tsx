import { useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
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

// 合并提示里的圈：18 像素见方，半径 7；周长约 44，canvas.module.css 的 mergeRingFill 按它走满
const RING = { viewBox: '0 0 18 18', center: 9, radius: 7 } as const;

/**
 * 合并的提示（需求 0013）：浮在指针上方、压在拖着的卡上面，圈在 0.35 秒里走满，满了写「松手并成页签」。
 * 换一张目标卡就重新画，圈从头走。
 */
export function MergeBadge(): ReactNode {
  const text = useText(messages);
  const pointer = useDrag((state) => state.mergePointer);
  const target = useDrag((state) => state.mergeTarget);
  if (pointer === null || target === null) {
    return null;
  }
  return (
    <div
      key={target.cardId}
      className={styles.mergeBadge}
      style={{ left: pointer.x, top: pointer.y }}
      data-merge-badge={target.isReady ? 'ready' : 'pending'}
    >
      <svg className={styles.mergeRing} viewBox={RING.viewBox} aria-hidden>
        <circle
          className={styles.mergeRingTrack}
          cx={RING.center}
          cy={RING.center}
          r={RING.radius}
        />
        <circle
          className={styles.mergeRingFill}
          cx={RING.center}
          cy={RING.center}
          r={RING.radius}
        />
      </svg>
      {target.isReady ? text.mergeHint : text.mergeWait}
    </div>
  );
}
