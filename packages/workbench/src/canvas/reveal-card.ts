import { cameraShowing, type CardState } from '@openatelier/client-core';
import { screenViewOf, viewCameraOf, type CanvasEnvironment } from './canvas-environment.ts';

/**
 * 卡没整个露出来就把镜头挪过去，挪最少的距离（需求 0186）。有红绿灯那块时只算它下面那一屏，卡的标题栏不会停在红绿灯底下
 * （需求 0197，设计第 10.5 节第 14 条）。镜头飞过去的动画、看不清时先回 100%、后台开的不跟过去在 0190 做。
 */
export function revealCard(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaSize, viewInsetTop } = environment;
  // 按「那一屏」的左上角当镜头算，算完再挪回画布区的左上角（往回挪同样的世界距离）
  const view = screenViewOf(camera.get(), areaSize, viewInsetTop);
  const shown = cameraShowing(view.camera, card.rect, view.area);
  if (shown !== view.camera) {
    camera.set(viewCameraOf(shown, -viewInsetTop));
  }
}
