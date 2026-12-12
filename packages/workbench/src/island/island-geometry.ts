// 浮岛停在哪的几何（需求 0195）：停在四条边中的一条上，沿着边停在任意位置；只算数，不碰 DOM，单独测。
import { isVerticalEdge, type PixelRect, type WindowEdge } from '@openatelier/ui';
import { NO_INSETS, type Insets } from '../overlay/overlay-store.ts';

/**
 * 浮岛停在哪：贴着哪条边，沿着这条边走到了哪。`ratio` 是浮岛在这条边上能停的那一段里的位置，0 是左端（竖边是上端），
 * 1 是右端（下端）。存比例而不存像素：窗口变大变小时按比例重新摆，不会跑出去。
 */
export interface IslandPlacement {
  readonly edge: WindowEdge;
  readonly ratio: number;
}

/** 宽高。 */
export interface IslandSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 浮岛能停的那一块：这一层多大，左上角有没有要让开的一角（Mac 客户端的红绿灯那块，需求 0197）。
 * `corner` 是从这一层左上角量起、要让开的宽高：贴上边时从它右边开始停，贴左边时从它下边开始停。
 */
export interface IslandArea extends IslandSize {
  readonly corner?: IslandSize | undefined;
}

/** 一个点：浮岛所在那一层的坐标。 */
export interface IslandPoint {
  readonly x: number;
  readonly y: number;
}

/** 默认停在右下角，主人点名说右下这块好用（设计第 10.2 节）；双击握把也回这里。 */
export const DEFAULT_ISLAND_PLACEMENT: IslandPlacement = { edge: 'bottom', ratio: 1 };

/** 浮岛离窗口边的距离，跟卡片的缝一样。 */
const ISLAND_MARGIN = 12;

const MIN_RATIO = 0;
const MAX_RATIO = 1;
const HALF = 2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 沿着这条边从哪开始能停：一般离起点一个边距；上边、左边有要让开的一角时从那一角外面开始。 */
function startOf(edge: WindowEdge, area: IslandArea): number {
  const { corner } = area;
  if (corner === undefined) {
    return ISLAND_MARGIN;
  }
  if (edge === 'top') {
    return Math.max(ISLAND_MARGIN, corner.width);
  }
  return edge === 'left' ? Math.max(ISLAND_MARGIN, corner.height) : ISLAND_MARGIN;
}

/** 沿着边能停的那一段多长：从起点到另一头留一个边距，再减去浮岛自己。放不下时是 0，浮岛贴着起点那一头。 */
function travelOf(edgeLength: number, islandLength: number, start: number): number {
  return Math.max(edgeLength - start - ISLAND_MARGIN - islandLength, 0);
}

/** 浮岛停在 `placement` 时的框。比例超出 0～1 的按两头算，所以永远在 `area` 里面（放得下的话）。 */
export function islandBoxOf(
  placement: IslandPlacement,
  island: IslandSize,
  area: IslandArea,
): PixelRect {
  const ratio = clamp(placement.ratio, MIN_RATIO, MAX_RATIO);
  const start = startOf(placement.edge, area);
  if (isVerticalEdge(placement.edge)) {
    const y = start + ratio * travelOf(area.height, island.height, start);
    const x = placement.edge === 'left' ? ISLAND_MARGIN : area.width - ISLAND_MARGIN - island.width;
    return { x, y, ...island };
  }
  const x = start + ratio * travelOf(area.width, island.width, start);
  const y = placement.edge === 'top' ? ISLAND_MARGIN : area.height - ISLAND_MARGIN - island.height;
  return { x, y, ...island };
}

const EDGES: readonly WindowEdge[] = ['bottom', 'top', 'right', 'left'];

/** {@link nearestPlacement} 的参数。 */
interface SnapInput {
  /** 浮岛此刻的中心。 */
  readonly center: IslandPoint;
  /** 横着、竖着摆时各多大：贴上去以后可能换个方向摆，沿着边的位置要按换了以后的大小算。 */
  readonly sizes: { readonly horizontal: IslandSize; readonly vertical: IslandSize };
  readonly area: IslandArea;
}

/** 浮岛贴到 `edge` 上沿着边该停在哪：沿边的位置照浮岛此刻的中心，按贴上去以后的大小算比例。 */
function placementOnEdge(edge: WindowEdge, input: SnapInput): IslandPlacement {
  const { center, sizes, area } = input;
  const isVertical = isVerticalEdge(edge);
  const size = isVertical ? sizes.vertical : sizes.horizontal;
  const start = startOf(edge, area);
  const travel = isVertical
    ? travelOf(area.height, size.height, start)
    : travelOf(area.width, size.width, start);
  const offset = isVertical
    ? center.y - size.height / HALF - start
    : center.x - size.width / HALF - start;
  return { edge, ratio: travel === 0 ? MIN_RATIO : clamp(offset / travel, MIN_RATIO, MAX_RATIO) };
}

/**
 * 拖浮岛松手时贴到哪（设计第 10.2 节）：四条边上各找浮岛贴上去的那个位置（沿着边照浮岛中心），挑离浮岛中心最近的；
 * 一样近时按下、上、右、左的先后。比的是贴上去以后的中心而不是到边的距离：横着的浮岛贴在下边的角上时，
 * 它离左边或右边可能比离下边还近，按到边的距离比，按一下握把就会被甩到竖边上去。
 */
export function nearestPlacement(input: SnapInput): IslandPlacement {
  const { center, sizes, area } = input;
  let nearest = DEFAULT_ISLAND_PLACEMENT;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const edge of EDGES) {
    const placement = placementOnEdge(edge, input);
    const size = isVerticalEdge(edge) ? sizes.vertical : sizes.horizontal;
    const box = islandBoxOf(placement, size, area);
    const distance = Math.hypot(
      box.x + box.width / HALF - center.x,
      box.y + box.height / HALF - center.y,
    );
    if (distance < nearestDistance) {
      nearest = placement;
      nearestDistance = distance;
    }
  }
  return nearest;
}

// 横着的浮岛高 32、竖着的宽 34（island.module.css），外面一个边距，里面再隔一个缝：放大的卡让开这么宽的一条
const HORIZONTAL_ISLAND_HEIGHT = 32;
const VERTICAL_ISLAND_WIDTH = 34;
const HORIZONTAL_BAND = ISLAND_MARGIN + HORIZONTAL_ISLAND_HEIGHT + ISLAND_MARGIN;
const VERTICAL_BAND = ISLAND_MARGIN + VERTICAL_ISLAND_WIDTH + ISLAND_MARGIN;

// 每条边让多少只有这四种：先建好，同一条边上挪动时登记的是同一个对象，读它的不用跟着重算
const BAND_INSETS: Readonly<Record<WindowEdge, Insets>> = {
  top: { ...NO_INSETS, top: HORIZONTAL_BAND },
  bottom: { ...NO_INSETS, bottom: HORIZONTAL_BAND },
  left: { ...NO_INSETS, left: VERTICAL_BAND },
  right: { ...NO_INSETS, right: VERTICAL_BAND },
};

/**
 * 放大的卡、开着的设置页让开浮岛那一条（设计第 10.2 节）：浮岛在上下边就让开那一边 56，竖着贴左右边就让开那一边 58，
 * 浮岛不盖住里面的东西。⌘\ 收成圆点时不让：那时是在藏浮层，只剩一个圆点盖着一角（照 tldraw 的专注模式）。
 */
export function islandBandInsets(edge: WindowEdge, isCollapsed: boolean): Insets {
  return isCollapsed ? NO_INSETS : BAND_INSETS[edge];
}
