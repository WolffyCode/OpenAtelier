import { zoomAfter, zoomCameraAt, type ZoomCommand } from '@openatelier/client-core';
import { stopCameraFlight } from './camera-flight.ts';
import type { CanvasEnvironment } from './canvas-environment.ts';

const HALF = 2;

/**
 * 以画布区正中为中心缩放（需求 0189）。一下就到，不飞：连按几下要一档一档地跳，飞到半路再按会从半路那个比例算下一档。
 * 镜头正在飞（双击飞回 100%、跳到一张卡）时先停在半路，从半路那个比例算下一档。放大着一张卡时不缩放（设计第 3.6 节）。
 */
export function zoomAroundCenter(environment: CanvasEnvironment, command: ZoomCommand): void {
  const { canvas, camera, areaSize } = environment;
  if (canvas.getState().maximizedCardId !== null) {
    return;
  }
  stopCameraFlight(camera);
  const current = camera.get();
  const center = { x: areaSize.width / HALF, y: areaSize.height / HALF };
  camera.set(zoomCameraAt(current, center, zoomAfter(command, current.zoom)));
}
