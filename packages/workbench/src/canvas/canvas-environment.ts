import type { CanvasHandle } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { createContext, useContext, type RefObject } from 'react';
import type { AreaSize, GridMetrics } from './grid-geometry.ts';
import type { LayerTransitions } from './layer-transitions.ts';

/** 画布里的卡片、拖动要用的东西：画布模型、网格尺寸、画布区大小、滚动容器。 */
export interface CanvasEnvironment {
  readonly canvasId: CanvasId;
  readonly canvas: CanvasHandle;
  readonly metrics: GridMetrics;
  /** 整个画布区的像素大小：悬浮卡的比例按它换算。 */
  readonly areaSize: AreaSize;
  /** 横向滚动的容器。 */
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  /** 整个画布区（固定卡和悬浮卡的坐标原点）。 */
  readonly areaRef: RefObject<HTMLDivElement | null>;
  /** 滚动画布当前看到的第一列。 */
  readonly currentViewCol: () => number;
  /** 换状态时卡挪到另一层，从旧位置滑过去。 */
  readonly layerTransitions: LayerTransitions;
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
