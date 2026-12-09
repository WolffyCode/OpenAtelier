import {
  screenPointOf,
  worldPointAt,
  type AreaSize,
  type Camera,
  type CanvasHandle,
  type CellSize,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { createContext, useContext, type RefObject } from 'react';
import type { MaximizedBox } from '../card/maximize-motion.ts';
import type { AreaBox } from '../links/link-geometry.ts';
import type { CameraStore } from './camera-store.ts';
import type { ZoomTierStore } from './zoom-tier.ts';

/** 画布里的卡片、拖动要用的东西：画布模型、画布区多大、一格多大、画布区的元素、镜头、缩放的档。 */
export interface CanvasEnvironment {
  readonly canvasId: CanvasId;
  readonly canvas: CanvasHandle;
  /** 画布区的像素大小。 */
  readonly areaSize: AreaSize;
  /** 一格多大：插件给的格子按它换成像素（需求 0186）。 */
  readonly cell: CellSize;
  /** 画布区：屏幕坐标的原点，世界层装在它里面。 */
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly camera: CameraStore;
  /** 放大的卡铺满的那一块：画布区让开浮岛那一条、红绿灯那一条以后剩下的（需求 0195、0197）。 */
  readonly maximizedBox: MaximizedBox;
  /** 此刻在缩放的哪一档（需求 0189）。 */
  readonly zoomTier: ZoomTierStore;
  /**
   * 画布区顶上被红绿灯那块占掉多高（需求 0197）：Mac 客户端不全屏时是 56，别处是 0。画布的「一屏」（格子大小、新卡在眼前
   * 找空位）从它下面算；镜头飞过去对准一张卡时，卡的标题栏也该停在它下面。
   */
  readonly viewInsetTop: number;
}

/** 画布的「一屏」：画布区去掉顶上红绿灯那一条（需求 0197）。格子大小、新卡在眼前找空位都按它算。 */
export function viewAreaOf(area: AreaSize, insetTop: number): AreaSize {
  return { width: area.width, height: Math.max(area.height - insetTop, 0) };
}

/** 「一屏」左上角那里的镜头：画布区的镜头往下挪过红绿灯那一条（需求 0197）。 */
export function viewCameraOf(camera: Camera, insetTop: number): Camera {
  return { ...camera, y: camera.y + insetTop / camera.zoom };
}

/** 「一屏」的镜头和大小（需求 0197）：报给运行时（新卡找空位）、镜头跟过去对准一张卡都按它算。 */
export function screenViewOf(
  camera: Camera,
  area: AreaSize,
  insetTop: number,
): { readonly camera: Camera; readonly area: AreaSize } {
  return { camera: viewCameraOf(camera, insetTop), area: viewAreaOf(area, insetTop) };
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

/**
 * 画布区左上角在窗口里的位置。要读布局，只在开拖、右键这种一下子的时候读，拖动中用缓存的（需求 0186：拖动中不读布局）。
 */
export function areaOriginOf(environment: CanvasEnvironment): WorldPoint {
  const box = environment.areaRef.current?.getBoundingClientRect();
  return { x: box?.left ?? 0, y: box?.top ?? 0 };
}

/** 窗口里的一点在不在画布区里：拖到画布区外面（顶栏、窗口边上留的缝）松手不算落下。 */
export function isInArea(
  environment: CanvasEnvironment,
  origin: WorldPoint,
  client: WorldPoint,
): boolean {
  const { width, height } = environment.areaSize;
  const x = client.x - origin.x;
  const y = client.y - origin.y;
  return x >= 0 && y >= 0 && x < width && y < height;
}

/** 窗口里的一点在世界里是哪一点；`origin` 是画布区左上角在窗口里的位置。 */
export function worldAtClient(
  environment: CanvasEnvironment,
  origin: WorldPoint,
  client: WorldPoint,
): WorldPoint {
  return worldPointAt(environment.camera.get(), { x: client.x - origin.x, y: client.y - origin.y });
}

/** 世界里的一块此刻画在画布区里的哪儿。 */
export function areaBoxOf(environment: CanvasEnvironment, rect: WorldRect): AreaBox {
  const camera = environment.camera.get();
  const topLeft = screenPointOf(camera, rect);
  const bottomRight = screenPointOf(camera, { x: rect.x + rect.w, y: rect.y + rect.h });
  return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
}
