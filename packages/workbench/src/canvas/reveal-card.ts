import {
  cameraFitting,
  cameraRevealing,
  type CardState,
  type WorldRect,
} from '@openatelier/client-core';
import { flyCamera } from './camera-flight.ts';
import type { CanvasEnvironment } from './canvas-environment.ts';

/** 卡没整个露出来就把镜头飞过去，缩得看不清就先回 100%（需求 0190，规则见 client-core 的 `cameraRevealing`）。 */
export function revealCard(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaSize, areaRef } = environment;
  const from = camera.get();
  const to = cameraRevealing(from, card.rect, areaSize);
  if (to === from) {
    return;
  }
  flyCamera(camera, to, { area: areaRef.current, size: areaSize });
}

/**
 * 镜头飞到把这几张卡框进眼前（需求 0191：⇧⌘1 看全部、⇧⌘2 对准当前卡，规则见 client-core 的 `cameraFitting`）。
 * 放大着一张卡时不动（放大时不能平移缩放，设计第 3.6 节）。
 */
export function frameCards(environment: CanvasEnvironment, rects: readonly WorldRect[]): void {
  const { canvas, camera, areaSize, areaRef } = environment;
  const to = cameraFitting(rects, areaSize);
  if (to === undefined || canvas.getState().maximizedCardId !== null) {
    return;
  }
  flyCamera(camera, to, { area: areaRef.current, size: areaSize });
}

/** 看全部（⇧⌘1、缩放菜单，需求 0191）：镜头飞到把画布上所有卡都框进眼前。 */
export function showAllCards(environment: CanvasEnvironment): void {
  frameCards(
    environment,
    environment.canvas.getState().cards.map((card) => card.rect),
  );
}
