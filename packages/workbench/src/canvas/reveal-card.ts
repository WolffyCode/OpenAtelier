import { cameraShowing, type CardState } from '@openatelier/client-core';
import type { CanvasEnvironment } from './canvas-environment.ts';

/**
 * 卡没整个露出来就把镜头挪过去，挪最少的距离（需求 0186）。镜头飞过去的动画、看不清时先回 100%、后台开的不跟过去在 0190 做。
 */
export function revealCard(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaSize } = environment;
  camera.set(cameraShowing(camera.get(), card.rect, areaSize));
}
