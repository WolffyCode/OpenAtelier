import { pannedCamera } from '../canvas/canvas-wheel.ts';
import { areaOriginOf, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import type { WorldPoint } from '@openatelier/client-core';

// 拖着卡、页签到画布区最边上这一条或外面，停一会儿画布就往那边走（设计第 4 节第 14 条）。只认最贴边的 14 像素：
// 第一排卡的标题栏离上边二十多像素，不能一拖就带走画布
const EDGE_BAND_PX = 14;
const EDGE_DWELL_MS = 180;
// 每秒走多少屏幕像素
const PAN_SPEED_PX_PER_SECOND = 720;
const MS_PER_SECOND = 1000;

/** 一个方向上要往哪边走：贴着起点那边是 -1，贴着终点那边是 1，中间是 0。 */
function axisDirection(value: number, start: number, size: number): number {
  if (value < start + EDGE_BAND_PX) {
    return -1;
  }
  return value > start + size - EDGE_BAND_PX ? 1 : 0;
}

/** 指针在边上要往哪边走：每个方向 -1、0、1。 */
function directionOf(
  client: WorldPoint,
  area: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): WorldPoint {
  return {
    x: axisDirection(client.x, area.x, area.width),
    y: axisDirection(client.y, area.y, area.height),
  };
}

/**
 * 拖动中的边缘自动平移（需求 0188，0023 的二维版）：指针停在画布区边上 {@link EDGE_DWELL_MS} 毫秒后，每帧按镜头
 * 往那边挪；离开边就停。画布区的位置开拖时量一次，拖动中不读布局。镜头一挪，拖着的东西按订阅的镜头跟着指针。
 */
export class EdgePan {
  private readonly environment: CanvasEnvironment;
  private readonly area: { x: number; y: number; width: number; height: number };
  private direction: WorldPoint = { x: 0, y: 0 };
  private dwellTimer = 0;
  private frameId = 0;
  private lastFrameAt = 0;

  constructor(environment: CanvasEnvironment) {
    this.environment = environment;
    const origin = areaOriginOf(environment);
    this.area = { ...origin, ...environment.areaSize };
  }

  /** 指针挪到了 `client`（屏幕坐标）。 */
  follow(client: WorldPoint): void {
    const next = directionOf(client, this.area);
    const isSameDirection = next.x === this.direction.x && next.y === this.direction.y;
    if (isSameDirection) {
      return;
    }
    this.stop();
    this.direction = next;
    const isAtEdge = next.x !== 0 || next.y !== 0;
    if (isAtEdge) {
      this.dwellTimer = window.setTimeout(() => this.startPanning(), EDGE_DWELL_MS);
    }
  }

  /** 松手、取消、离开边时：不再挪。 */
  stop(): void {
    window.clearTimeout(this.dwellTimer);
    cancelAnimationFrame(this.frameId);
    this.lastFrameAt = 0;
  }

  private startPanning(): void {
    const step = (now: number): void => {
      const elapsed = this.lastFrameAt === 0 ? 0 : now - this.lastFrameAt;
      this.lastFrameAt = now;
      const distance = (PAN_SPEED_PX_PER_SECOND * elapsed) / MS_PER_SECOND;
      const { camera } = this.environment;
      camera.set(
        pannedCamera(camera.get(), {
          x: this.direction.x * distance,
          y: this.direction.y * distance,
        }),
      );
      this.frameId = requestAnimationFrame(step);
    };
    this.frameId = requestAnimationFrame(step);
  }
}
