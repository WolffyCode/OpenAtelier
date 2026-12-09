import type { Camera, CellSize } from '@openatelier/client-core';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useCanvasEnvironment } from './canvas-environment.ts';
import styles from './canvas.module.css';
import { useDrag } from './drag-store.ts';

const HALF = 2;
// 看不见的时候镜头停下这么久才改一次（跟镜头停下记进模型的 220 毫秒一样）
const HIDDEN_SETTLE_MS = 220;

/** 网格点的间距和起点跟着镜头：每半格一个点，缩放了点也跟着疏密，平移了点跟着走。 */
function dotsStyleOf(camera: Camera, cell: CellSize): { size: string; position: string } {
  const stepX = (cell.w / HALF) * camera.zoom;
  const stepY = (cell.h / HALF) * camera.zoom;
  return {
    size: `${String(stepX)}px ${String(stepY)}px`,
    position: `${String(-camera.x * camera.zoom)}px ${String(-camera.y * camera.zoom)}px`,
  };
}

/**
 * 拖动、改大小时浮现的网格点（需求 0186）：画在画布区上、跟着镜头走，松手后淡出，平时看不见。
 * 看得见时镜头一变就直接改样式，不经过 React；看不见时等镜头停下 {@link HIDDEN_SETTLE_MS} 再改一次
 * （平移、缩放每帧都改背景要重画整个画布区），再亮起来时按当时的镜头马上画。
 */
export function GridDots(): ReactNode {
  const isVisible = useDrag((state) => state.isGridVisible);
  const { camera, cell } = useCanvasEnvironment();
  const dotsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dots = dotsRef.current;
    if (dots === null) {
      return undefined;
    }
    const paint = (current: Camera): void => {
      const style = dotsStyleOf(current, cell);
      dots.style.backgroundSize = style.size;
      dots.style.backgroundPosition = style.position;
    };
    paint(camera.get());
    let settleTimer = 0;
    const stopWatching = camera.subscribe((current) => {
      if (isVisible) {
        paint(current);
        return;
      }
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => paint(camera.get()), HIDDEN_SETTLE_MS);
    });
    return () => {
      window.clearTimeout(settleTimer);
      stopWatching();
    };
  }, [camera, cell, isVisible]);
  return <div ref={dotsRef} className={styles.gridDots} data-grid-dots data-visible={isVisible} />;
}
