import type { CanvasHandle } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { createContext, useContext, type RefObject } from 'react';
import type { GridMetrics } from './grid-geometry.ts';

/** 画布里的卡片、拖动要用的东西：画布模型、网格尺寸、滚动容器。 */
export interface CanvasEnvironment {
  readonly canvasId: CanvasId;
  readonly canvas: CanvasHandle;
  readonly metrics: GridMetrics;
  /** 横向滚动的容器。 */
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  /** 整个画布区（固定区的坐标原点）。 */
  readonly areaRef: RefObject<HTMLDivElement | null>;
  /** 滚动画布当前看到的第一列。 */
  readonly currentViewCol: () => number;
}

/** 当前画布的环境。 */
export const CanvasEnvironmentContext = createContext<CanvasEnvironment | null>(null);

/** 取当前画布的环境。 */
export function useCanvasEnvironment(): CanvasEnvironment {
  const environment = useContext(CanvasEnvironmentContext);
  if (environment === null) {
    throw new Error('只能在画布里面用');
  }
  return environment;
}
