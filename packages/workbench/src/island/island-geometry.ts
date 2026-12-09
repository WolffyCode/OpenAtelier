// 浮岛停在哪的几何（需求 0195）：停在四条边中的一条上，沿着边停在任意位置；只算数，不碰 DOM，单独测。

/** 浮岛贴着的那条边。贴左右两边时竖着摆。 */
export type IslandEdge = 'top' | 'bottom' | 'left' | 'right';

/**
 * 浮岛停在哪：贴着哪条边，沿着这条边走到了哪。`ratio` 是浮岛在这条边上能停的那一段里的位置，0 是左端（竖边是上端），
 * 1 是右端（下端）。存比例而不存像素：窗口变大变小时按比例重新摆，不会跑出去。
 */
export interface IslandPlacement {
  readonly edge: IslandEdge;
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

/**
 * 一个框：左上角和宽高。坐标系由用它的地方定：浮岛的几何按浮岛那一层的坐标算，交给别处的（`ui-store` 的
 * `islandBox`、`settingsOrigin`）是视口坐标，量弹出位置时交进来的也是视口坐标。
 */
export interface Box extends IslandSize {
  readonly x: number;
  readonly y: number;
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

// 从浮岛弹出的东西离浮岛这么远
const POPOVER_GAP = 6;
// 弹出的东西离窗口边至少这么远
const POPOVER_SCREEN_MARGIN = 8;
const MIN_RATIO = 0;
const MAX_RATIO = 1;
const HALF = 2;

/** 贴左右两边时竖着摆。 */
export function isVerticalEdge(edge: IslandEdge): boolean {
  return edge === 'left' || edge === 'right';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 沿着这条边从哪开始能停：一般离起点一个边距；上边、左边有要让开的一角时从那一角外面开始。 */
function startOf(edge: IslandEdge, area: IslandArea): number {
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
export function islandBoxOf(placement: IslandPlacement, island: IslandSize, area: IslandArea): Box {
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

const EDGES: readonly IslandEdge[] = ['bottom', 'top', 'right', 'left'];

/** {@link nearestPlacement} 的参数。 */
interface SnapInput {
  /** 浮岛此刻的中心。 */
  readonly center: IslandPoint;
  /** 横着、竖着摆时各多大：贴上去以后可能换个方向摆，沿着边的位置要按换了以后的大小算。 */
  readonly sizes: { readonly horizontal: IslandSize; readonly vertical: IslandSize };
  readonly area: IslandArea;
}

/** 浮岛贴到 `edge` 上沿着边该停在哪：沿边的位置照浮岛此刻的中心，按贴上去以后的大小算比例。 */
function placementOnEdge(edge: IslandEdge, input: SnapInput): IslandPlacement {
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

/**
 * 从浮岛弹出的东西（菜单、列表、面板、小地图）放在哪（设计第 10.2 节）：往画布里面弹，浮岛在下面就往上、在上面就往下、
 * 竖着贴边的往旁边；跟浮岛同一侧对齐，浮岛在边上的哪一半就往哪一半靠，不会伸出窗口。
 * `island` 是浮岛的框，`anchor` 是点开它的那个按钮的框，`popup` 是弹出的东西多大，`screen` 是窗口多大，都是屏幕坐标。
 */
export function islandPopoverPlacement(input: {
  readonly edge: IslandEdge;
  readonly island: Box;
  readonly anchor: Box;
  readonly popup: IslandSize;
  readonly screen: IslandSize;
}): IslandPoint {
  const { edge, island, anchor, popup, screen } = input;
  const maxX = screen.width - popup.width - POPOVER_SCREEN_MARGIN;
  const maxY = screen.height - popup.height - POPOVER_SCREEN_MARGIN;
  if (isVerticalEdge(edge)) {
    const x =
      edge === 'left'
        ? island.x + island.width + POPOVER_GAP
        : island.x - POPOVER_GAP - popup.width;
    const y = anchor.y + anchor.height / HALF - popup.height / HALF;
    return {
      x: clamp(x, POPOVER_SCREEN_MARGIN, maxX),
      y: clamp(y, POPOVER_SCREEN_MARGIN, maxY),
    };
  }
  const y =
    edge === 'bottom'
      ? island.y - POPOVER_GAP - popup.height
      : island.y + island.height + POPOVER_GAP;
  const isOnRightHalf = island.x + island.width / HALF > screen.width / HALF;
  const x = isOnRightHalf ? island.x + island.width - popup.width : island.x;
  return {
    x: clamp(x, POPOVER_SCREEN_MARGIN, maxX),
    y: clamp(y, POPOVER_SCREEN_MARGIN, maxY),
  };
}

/** 一个框四边各往里让多少。 */
export interface IslandInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

// 横着的浮岛高 32、竖着的宽 34（island.module.css），外面一个边距，里面再隔一个缝：放大的卡让开这么宽的一条
const HORIZONTAL_ISLAND_HEIGHT = 32;
const VERTICAL_ISLAND_WIDTH = 34;
const HORIZONTAL_BAND = ISLAND_MARGIN + HORIZONTAL_ISLAND_HEIGHT + ISLAND_MARGIN;
const VERTICAL_BAND = ISLAND_MARGIN + VERTICAL_ISLAND_WIDTH + ISLAND_MARGIN;

const NO_INSETS: IslandInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * 放大的卡、开着的设置页让开浮岛那一条（设计第 10.2 节）：浮岛在上下边就让开那一边 56，竖着贴左右边就让开那一边 58，
 * 浮岛不盖住里面的东西。⌘\ 收成圆点时不让：那时是在藏浮层，只剩一个圆点盖着一角（照 tldraw 的专注模式）。
 */
export function islandBandInsets(edge: IslandEdge, isCollapsed: boolean): IslandInsets {
  if (isCollapsed) {
    return NO_INSETS;
  }
  const band = isVerticalEdge(edge) ? VERTICAL_BAND : HORIZONTAL_BAND;
  return { ...NO_INSETS, [edge]: band };
}
