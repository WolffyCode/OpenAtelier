import type { WorldPoint, WorldRect } from './world.ts';

// 小地图（需求 0191，设计第 3.6 节）：把所有卡和眼前这一块缩进一个小框里，四边留 8%

const PADDING_RATIO = 0.08;
const BOTH_SIDES = 2;

/** 世界坐标和小地图上的像素怎么换：小地图上的点 = 世界里的点 × `scale` + `offset`。 */
export interface MinimapProjection {
  readonly scale: number;
  readonly offset: WorldPoint;
}

/** 小地图的像素大小。 */
export interface MinimapSize {
  readonly width: number;
  readonly height: number;
}

/** 把 `rects`（所有卡和眼前这一块）整个放进小地图、居中、四边留 8% 的换算。 */
export function minimapProjectionOf(
  rects: readonly WorldRect[],
  size: MinimapSize,
): MinimapProjection {
  const [first, ...rest] = rects;
  if (first === undefined) {
    return { scale: 1, offset: { x: 0, y: 0 } };
  }
  const left = Math.min(first.x, ...rest.map((rect) => rect.x));
  const top = Math.min(first.y, ...rest.map((rect) => rect.y));
  const width = Math.max(first.x + first.w, ...rest.map((rect) => rect.x + rect.w)) - left;
  const height = Math.max(first.y + first.h, ...rest.map((rect) => rect.y + rect.h)) - top;
  const padded = {
    width: width * (1 + PADDING_RATIO * BOTH_SIDES),
    height: height * (1 + PADDING_RATIO * BOTH_SIDES),
  };
  const scale = Math.min(
    size.width / Math.max(1, padded.width),
    size.height / Math.max(1, padded.height),
  );
  return {
    scale,
    offset: {
      x: (size.width - width * scale) / BOTH_SIDES - left * scale,
      y: (size.height - height * scale) / BOTH_SIDES - top * scale,
    },
  };
}

/** 世界里的一块在小地图上画在哪。 */
export function minimapRectOf(projection: MinimapProjection, rect: WorldRect): WorldRect {
  const { scale, offset } = projection;
  return {
    x: rect.x * scale + offset.x,
    y: rect.y * scale + offset.y,
    w: rect.w * scale,
    h: rect.h * scale,
  };
}

/** 小地图上的一点是世界里的哪一点。 */
export function worldAtMinimap(projection: MinimapProjection, point: WorldPoint): WorldPoint {
  const { scale, offset } = projection;
  return { x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale };
}
