import { cameraRevealing, type CardState } from '@openatelier/client-core';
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
