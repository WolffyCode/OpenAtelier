import type { Camera, CellSize } from '@openatelier/client-core';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useCanvasEnvironment } from './canvas-environment.ts';
import styles from './canvas.module.css';
import { useDrag } from './drag-store.ts';

const HALF = 2;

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
 * 镜头一变就直接改样式，不经过 React。
 */
export function GridDots(): ReactNode {
  const isVisible = useDrag((state) => state.isGridVisible);
  const { camera, cell } = useCanvasEnvironment();
  const dotsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dots = dotsRef.current;
    // 看不见的时候不跟着镜头改：平移、缩放每帧都改背景要重画整个画布区
    if (dots === null || !isVisible) {
      return undefined;
    }
    const paint = (current: Camera): void => {
      const style = dotsStyleOf(current, cell);
      dots.style.backgroundSize = style.size;
      dots.style.backgroundPosition = style.position;
    };
    paint(camera.get());
    return camera.subscribe(paint);
  }, [camera, cell, isVisible]);
  return <div ref={dotsRef} className={styles.gridDots} data-grid-dots data-visible={isVisible} />;
}
