import { GRID_ROWS, type GridSize } from '@openatelier/sdk';

// 无限画布的坐标（需求 0186）：卡片摆在一层「世界」里，用 100% 缩放时的像素当单位；镜头决定画布区看着世界的哪一块、
// 缩放多少。插件照旧按「列 × 行」给 defaultSize，开卡那一刻按画布区的大小换成像素，之后卡片就是固定像素。

/** 一屏的列数：开卡时一列宽 = 画布区宽 / 32（扣掉四周的边）。 */
export const VISIBLE_COLS = 32;

/**
 * 卡片之间留的缝（像素）。取 openidea 岛里内容离岛边的距离 `--tree-inset`：它岛与岛之间只隔 6 像素，
 * 可那是几块大面板；画布上的卡片小而多，隔得太近分不清是几张。自动摆放的新卡跟谁都隔这么远。
 */
export const CARD_GAP = 12;

/** 世界里的一块矩形（100% 缩放时的像素）：左上角 `x`、`y`，宽 `w`、高 `h`。 */
export interface WorldRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 世界里的一点。 */
export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

/** 镜头：画布区左上角对着世界里哪一点，缩放多少（1 是 100%）。每张画布一份，存在画布里。 */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** 缩放的下限：10%。 */
export const ZOOM_MIN = 0.1;
/** 缩放的上限：200%。 */
export const ZOOM_MAX = 2;

/** 新画布的镜头：世界原点在画布区左上角，100%。 */
export const HOME_CAMERA: Camera = { x: 0, y: 0, zoom: 1 };

/** 一格多大（像素）：插件给的格子按它换成像素。 */
export interface CellSize {
  readonly w: number;
  readonly h: number;
}

/** 画布区的像素大小。 */
export interface AreaSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 画布此刻看到的样子，改布局的命令要用：视口在世界里是哪一块（新卡在眼前找空位），一格多大（格子换像素）。
 * 只有界面量得到画布区多大，所以由界面报给运行时。
 */
export interface CanvasView {
  readonly viewport: WorldRect;
  readonly cell: CellSize;
}

/** 还没量到画布区时按这么大算：新卡大小、空位都不至于离谱，量到以后就换成真的。 */
export const DEFAULT_AREA: AreaSize = { width: 1440, height: 860 };

const MIN_CELL_PX = 1;

/** 按画布区大小算一格多大：一屏 32 列、16 行，四周各留半个缝。 */
export function cellSizeOf(area: AreaSize): CellSize {
  return {
    w: Math.max(MIN_CELL_PX, (area.width - CARD_GAP) / VISIBLE_COLS),
    h: Math.max(MIN_CELL_PX, (area.height - CARD_GAP) / GRID_ROWS),
  };
}

/**
 * 格子大小换成卡片的像素大小：每格一份，扣掉一个缝。所以 16 行的卡正好是 100% 下一屏高减去上下各留的那点。
 */
export function cardPixelSize(size: GridSize, cell: CellSize): { w: number; h: number } {
  return { w: size.w * cell.w - CARD_GAP, h: size.h * cell.h - CARD_GAP };
}

/** 卡片像素大小反推占几列几行（四舍五入）：只给还在读 `cols`、`rows` 的视图用。 */
export function cellSpanOf(
  size: { readonly w: number; readonly h: number },
  cell: CellSize,
): GridSize {
  return {
    w: Math.round((size.w + CARD_GAP) / cell.w),
    h: Math.round((size.h + CARD_GAP) / cell.h),
  };
}

/** 镜头看着的世界那一块。 */
export function viewportOf(camera: Camera, area: AreaSize): WorldRect {
  return { x: camera.x, y: camera.y, w: area.width / camera.zoom, h: area.height / camera.zoom };
}

/**
 * 画布的「一屏」（需求 0197）：画布区顶上被占掉一条（Mac 客户端的红绿灯那一条）以后剩下的那块，
 * 它的大小和它左上角那里的镜头。没被占（浏览器页面、全屏）时就是整个画布区。
 */
export interface ScreenView {
  readonly camera: Camera;
  readonly area: AreaSize;
}

/** 画布区去掉顶上 `insetTop` 像素以后的大小：格子大小、新卡在眼前找空位都按它算。 */
export function viewAreaOf(area: AreaSize, insetTop: number): AreaSize {
  return { width: area.width, height: Math.max(area.height - insetTop, 0) };
}

/** 画布区的镜头往下挪过顶上 `insetTop` 像素（屏幕上的），就是「一屏」左上角那里的镜头；`insetTop` 给负数是挪回来。 */
function cameraBelow(camera: Camera, insetTop: number): Camera {
  return { ...camera, y: camera.y + insetTop / camera.zoom };
}

/** 「一屏」：报给运行时的镜头和画布区、画眼前那一块都按它。 */
export function screenViewOf(camera: Camera, area: AreaSize, insetTop: number): ScreenView {
  return { camera: cameraBelow(camera, insetTop), area: viewAreaOf(area, insetTop) };
}

/**
 * 在「一屏」里定镜头（需求 0197）：`plan` 拿「一屏」左上角那里的镜头和「一屏」的大小算（露出一张卡、框进几张卡、
 * 对准一点），算出的镜头再挪回画布区左上角。`plan` 原样交回「一屏」的镜头（不用动）时返回原来的 `camera`；
 * 交回 `undefined`（没得算）时也是 `undefined`。
 */
export function cameraPlannedInView(
  current: { readonly camera: Camera; readonly area: AreaSize; readonly insetTop: number },
  plan: (view: ScreenView) => Camera | undefined,
): Camera | undefined {
  const { camera, area, insetTop } = current;
  const view = screenViewOf(camera, area, insetTop);
  const planned = plan(view);
  if (planned === undefined) {
    return undefined;
  }
  if (planned === view.camera) {
    return camera;
  }
  return cameraBelow(planned, -insetTop);
}

/** 镜头和画布区合成命令要的视图。 */
export function canvasViewOf(camera: Camera, area: AreaSize): CanvasView {
  return { viewport: viewportOf(camera, area), cell: cellSizeOf(area) };
}

/** 把缩放夹进 10%～200%。 */
export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

/** 画布区里的一点（相对画布区左上角的屏幕像素）在世界里是哪一点。 */
export function worldPointAt(camera: Camera, screen: WorldPoint): WorldPoint {
  return { x: camera.x + screen.x / camera.zoom, y: camera.y + screen.y / camera.zoom };
}

/** 世界里的一点此刻在画布区里的哪一点（相对画布区左上角的屏幕像素）：{@link worldPointAt} 反过来。 */
export function screenPointOf(camera: Camera, world: WorldPoint): WorldPoint {
  return { x: (world.x - camera.x) * camera.zoom, y: (world.y - camera.y) * camera.zoom };
}

/** 以画布区里的一点为中心缩放到 `zoom`：那一点下面的世界坐标不动。 */
export function zoomCameraAt(camera: Camera, screen: WorldPoint, zoom: number): Camera {
  const next = clampZoom(zoom);
  const anchor = worldPointAt(camera, screen);
  return { x: anchor.x - screen.x / next, y: anchor.y - screen.y / next, zoom: next };
}

/** 世界里一点在不在这块矩形里（左边、上边算里面，右边、下边算外面）。 */
export function isPointInRect(point: WorldPoint, rect: WorldRect): boolean {
  const isWithinX = point.x >= rect.x && point.x < rect.x + rect.w;
  return isWithinX && point.y >= rect.y && point.y < rect.y + rect.h;
}

/** 把几块矩形都框住的最小外框；没有矩形就是 `undefined`。 */
export function boundsOf(rects: readonly WorldRect[]): WorldRect | undefined {
  const [first, ...rest] = rects;
  if (first === undefined) {
    return undefined;
  }
  const left = Math.min(first.x, ...rest.map((rect) => rect.x));
  const top = Math.min(first.y, ...rest.map((rect) => rect.y));
  const right = Math.max(first.x + first.w, ...rest.map((rect) => rect.x + rect.w));
  const bottom = Math.max(first.y + first.h, ...rest.map((rect) => rect.y + rect.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** 两块矩形有没有重叠（只碰到边不算）。 */
export function rectsOverlap(first: WorldRect, second: WorldRect): boolean {
  const isApartHorizontally = first.x + first.w <= second.x || second.x + second.w <= first.x;
  const isApartVertically = first.y + first.h <= second.y || second.y + second.h <= first.y;
  return !isApartHorizontally && !isApartVertically;
}

/** 两块矩形是不是一模一样：拖动、改大小松手时用它判断「其实没动过」。 */
export function isSameRect(first: WorldRect, second: WorldRect): boolean {
  return (
    first.x === second.x && first.y === second.y && first.w === second.w && first.h === second.h
  );
}

/** 缩放时被拖的那条边或那个角。 */
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
