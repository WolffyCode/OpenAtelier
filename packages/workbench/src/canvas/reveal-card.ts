import { cameraRevealing, type CardState } from '@openatelier/client-core';
import { flyCamera } from './camera-flight.ts';
import { screenViewOf, viewCameraOf, type CanvasEnvironment } from './canvas-environment.ts';

/**
 * 卡没整个露出来就把镜头飞过去，缩得看不清就先回 100%（需求 0190，规则见 client-core 的 `cameraRevealing`）。
 * 有红绿灯那块时只算它下面那一屏，卡的标题栏不会停在红绿灯底下（需求 0197，设计第 10.5 节第 14 条）。
 */
export function revealCard(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaSize, areaRef, viewInsetTop } = environment;
  // 按「那一屏」的左上角当镜头算，算完再挪回画布区的左上角（往回挪同样的屏幕距离）
  const view = screenViewOf(camera.get(), areaSize, viewInsetTop);
  const target = cameraRevealing(view.camera, card.rect, view.area);
  if (target === view.camera) {
    return;
  }
  flyCamera(camera, viewCameraOf(target, -viewInsetTop), { area: areaRef.current, size: areaSize });
}
