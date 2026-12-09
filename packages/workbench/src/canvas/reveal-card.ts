import {
  canvasViewOf,
  type AreaSize,
  type Camera,
  type CardState,
  type WorldRect,
} from '@openatelier/client-core';
import { flyCamera } from './camera-flight.ts';
import type { CanvasEnvironment } from './canvas-environment.ts';

// 镜头跟过去以后卡四周留这么多（屏幕像素），不贴着视口的边（设计第 3.1 节）
const REVEAL_MARGIN_PX = 28;
/**
 * 缩到这个比例以下字就看不清了（14 像素的正文缩到约 8.4 像素，设计第 3.4 节）：打开东西时先回 100%。
 * 临时的：跟缩放三档（0189）的 `zoom-levels.ts` 里的同一个数，两份谁后合进 alpha，谁删掉这一份、改用那边的。
 */
const READABLE_ZOOM = 0.6;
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
function cameraShowing(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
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

/** 一条轴上让 [start, start + length) 居中的镜头起点；比视口还长就对齐开头、留出边。 */
function centeredStart(start: number, length: number, view: number): number {
  if (length + REVEAL_MARGIN_PX * BOTH_SIDES > view) {
    return start - REVEAL_MARGIN_PX;
  }
  return start + length / BOTH_SIDES - view / BOTH_SIDES;
}

/**
 * 回到 100% 看清 `rect` 的镜头：放得下就摆在画布区正中，放不下就左上角对齐、留出边。镜头跟到一张卡时缩得看不清
 * （需求 0190），缩略、摘要档双击一张卡飞回 100%（需求 0189）都用它。
 */
export function cameraAtActualSize(rect: WorldRect, area: AreaSize): Camera {
  return {
    x: centeredStart(rect.x, rect.w, area.width),
    y: centeredStart(rect.y, rect.h, area.height),
    zoom: 1,
  };
}

/**
 * 把一张卡露出来要飞到的镜头（需求 0190，设计第 3.1 节）：缩得看不清（小于 {@link READABLE_ZOOM}）就回 100%、
 * 把卡摆在正中；不然挪最少的距离把它整个露出来，四边留 28 像素；已经整个看得见就是原来的镜头。
 */
export function cameraRevealing(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
  if (camera.zoom < READABLE_ZOOM) {
    return cameraAtActualSize(rect, area);
  }
  return cameraShowing(camera, rect, area);
}

/** 一张卡露在视口里的部分占它自己多大（0～1）。 */
export function visibleShareOf(camera: Camera, rect: WorldRect, area: AreaSize): number {
  const { viewport } = canvasViewOf(camera, area);
  const width = Math.min(rect.x + rect.w, viewport.x + viewport.w) - Math.max(rect.x, viewport.x);
  const height = Math.min(rect.y + rect.h, viewport.y + viewport.h) - Math.max(rect.y, viewport.y);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  return (width * height) / (rect.w * rect.h);
}

/** 卡没整个露出来就把镜头飞过去（需求 0190）；已经看得见就不动。 */
export function revealCard(environment: CanvasEnvironment, card: CardState): void {
  const { camera, areaSize, areaRef } = environment;
  const from = camera.get();
  const to = cameraRevealing(from, card.rect, areaSize);
  if (to === from) {
    return;
  }
  flyCamera(camera, to, { area: areaRef.current, size: areaSize });
}
