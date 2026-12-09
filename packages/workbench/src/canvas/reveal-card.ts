import {
  canvasViewOf,
  type Camera,
  type CardState,
  type WorldRect,
} from '@openatelier/client-core';
import { viewAreaOf, type CanvasEnvironment } from './canvas-environment.ts';

// 镜头跟过去以后卡四周留这么多（屏幕像素），不贴着视口的边（设计第 3.1 节）
const REVEAL_MARGIN_PX = 28;
const BOTH_SIDES = 2;

/** 一条轴上要挪多少才能把 [start, start + length) 整个露出来：已经露着就不挪；比视口还长就对齐开头。 */
function shiftToShow(
  range: { start: number; length: number },
  view: { start: number; length: number },
  margin: number,
): number {
  const isTooLong = range.length + margin * BOTH_SIDES > view.length;
  if (isTooLong || range.start - margin < view.start) {
    return range.start - margin - view.start;
  }
  const overflow = range.start + range.length + margin - (view.start + view.length);
  return overflow > 0 ? overflow : 0;
}

/** 把 `rect` 整个露出来、挪得最少的镜头；已经整个看得见就原样返回。 */
function cameraShowing(
  camera: Camera,
  rect: WorldRect,
  area: { width: number; height: number },
): Camera {
  const { viewport } = canvasViewOf(camera, area);
  const margin = REVEAL_MARGIN_PX / camera.zoom;
  const dx = shiftToShow(
    { start: rect.x, length: rect.w },
    { start: viewport.x, length: viewport.w },
    margin,
  );
  const dy = shiftToShow(
    { start: rect.y, length: rect.h },
    { start: viewport.y, length: viewport.h },
    margin,
  );
  return dx === 0 && dy === 0 ? camera : { ...camera, x: camera.x + dx, y: camera.y + dy };
}

/**
 * 卡没整个露出来就把镜头挪过去，挪最少的距离（需求 0186）。有红绿灯那块时只算它下面那一屏，卡的标题栏不会停在红绿灯底下
 * （需求 0197，设计第 10.5 节第 14 条）。镜头飞过去的动画、看不清时先回 100%、后台开的不跟过去在 0190 做。
 */
export function revealCard(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaSize, viewInsetTop } = environment;
  const current = camera.get();
  // 按「那一屏」的左上角当镜头算，算完再挪回画布区的左上角
  const inset = viewInsetTop / current.zoom;
  const viewCamera = { ...current, y: current.y + inset };
  const shown = cameraShowing(viewCamera, card.rect, viewAreaOf(areaSize, viewInsetTop));
  if (shown !== viewCamera) {
    camera.set({ ...shown, y: shown.y - inset });
  }
}
