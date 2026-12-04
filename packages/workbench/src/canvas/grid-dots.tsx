import type { ReactNode } from 'react';
import { useCanvasEnvironment } from './canvas-environment.ts';
import styles from './canvas.module.css';
import { useDrag } from './drag-store.ts';
import { GRID_PAD } from './grid-geometry.ts';

const HALF = 2;
const QUARTER = 4;

/**
 * 拖动、缩放时浮现的网格点：每半列、半行一个点，比格子密一倍；松手后淡出，平时看不见。
 * 渐变的点画在每一小块的正中间，所以起点往左上挪半块，点才正好落在格线交点和格子中心上。
 */
export function GridDots(): ReactNode {
  const isVisible = useDrag((state) => state.isGridVisible);
  const { metrics } = useCanvasEnvironment();
  const dots = {
    backgroundSize: `${metrics.colPx / HALF}px ${metrics.rowPx / HALF}px`,
    backgroundPosition: `${GRID_PAD - metrics.colPx / QUARTER}px ${GRID_PAD - metrics.rowPx / QUARTER}px`,
  };
  return <div className={styles.gridDots} data-grid-dots data-visible={isVisible} style={dots} />;
}
