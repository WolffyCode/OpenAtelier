import {
  boundsOf,
  canvasViewOf,
  worldPointAt,
  ZOOM_MAX,
  ZOOM_MIN,
  type AreaSize,
  type Camera,
  type WorldPoint,
  type WorldRect,
} from './world.ts';

// 镜头的规则（需求 0186、0189）：把一张卡露出来、回 100% 看清一张卡、缩放的三档和 ⌘= ⌘- 的档。都是纯函数，
// 外壳只负责把算出来的镜头交给镜头（直接设，或者飞过去）。

/**
 * 缩放的三档（设计第 3.4 节）：
 * - `full` 照常：卡里的内容照常点、打字、滚动。
 * - `glance` 缩略：内容照常画，但不接鼠标键盘；按住卡上哪里都能拖，双击飞回 100%。
 * - `summary` 摘要：内容藏起来，换成摘要面（类型色条、页签图标、名字、未保存的点）。
 */
export type ZoomTier = 'full' | 'glance' | 'summary';

// 「照常」档的下限（需求 0217，主人 2026-12-09 晚试用后定）：50% 及以上卡片都要能操作，14 像素的正文这时约 7 像素，
// 还认得出（OpenCove 取得更保守，点远景方块飞到至少 0.6，`opencove@9860525d:…/view/canvasLod.ts:13`）
const READABLE_ZOOM = 0.5;
// 「摘要」档的上限：低于它只画摘要面（Heptabase 低于 30% 只显示标题，OpenCove ≤ 0.25 进远景）
const SUMMARY_ZOOM = 0.3;
// 往回换档要多过这么多才换，停在边上不来回闪（照 OpenCove 0.25 进、0.28 出）
const TIER_BAND = 0.03;
// 浮点误差：0.5 乘除几次以后可能是 0.4999999
const EPSILON = 1e-6;

// ⌘= ⌘- 按档跳的那几档（需求 0217，设计第 3.4 节）：10%～200% 每 10% 一档。按「第几个十分之一」除出来，不累加，
// 档位上没有 0.30000000000000004 这种数
const STEPS_PER_ACTUAL_SIZE = 10;
const ZOOM_STEPS: readonly number[] = Array.from(
  { length: Math.round(ZOOM_MAX * STEPS_PER_ACTUAL_SIZE) },
  (_, index) => (index + 1) / STEPS_PER_ACTUAL_SIZE,
);
const ACTUAL_SIZE = 1;

// 镜头跟过去以后卡四周留这么多（屏幕像素），不贴着视口的边（设计第 3.1 节）
const REVEAL_MARGIN_PX = 28;
const BOTH_SIDES = 2;

/**
 * 这个缩放比例在哪一档。带迟滞：往下按阈值换，往回要多过 3% 才换，`previous` 是此刻在哪一档。
 */
export function zoomTierOf(zoom: number, previous: ZoomTier): ZoomTier {
  const fullFrom = previous === 'full' ? READABLE_ZOOM : READABLE_ZOOM + TIER_BAND;
  const glanceFrom = previous === 'summary' ? SUMMARY_ZOOM + TIER_BAND : SUMMARY_ZOOM;
  if (zoom >= fullFrom - EPSILON) {
    return 'full';
  }
  return zoom >= glanceFrom - EPSILON ? 'glance' : 'summary';
}

/**
 * ⌘= ⌘- 跳到的下一档：比此刻大（`direction` 为 1）或小（-1）的最近那一档；已经在最外面一档就停在上限、下限。
 * 捏合停在两档之间时，往哪边按就跳到那边最近的一档。
 */
export function nextZoomStep(zoom: number, direction: 1 | -1): number {
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > zoom + EPSILON) ?? ZOOM_MAX;
  }
  return ZOOM_STEPS.findLast((step) => step < zoom - EPSILON) ?? ZOOM_MIN;
}

/** 缩放菜单和 ⌘= ⌘- ⌘0 的一条：名字就是外壳快捷键的名字。 */
export type ZoomCommand = 'zoomIn' | 'zoomOut' | 'zoomReset';

/** 这一条把此刻的缩放比例换成多少。 */
export function zoomAfter(command: ZoomCommand, zoom: number): number {
  if (command === 'zoomReset') {
    return ACTUAL_SIZE;
  }
  return nextZoomStep(zoom, command === 'zoomIn' ? 1 : -1);
}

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

/** 把 `rect` 整个露出来、挪得最少的镜头（缩放不变）；已经整个看得见就原样返回。 */
export function cameraShowing(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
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
 * 回到 100% 看清 `rect` 的镜头（需求 0189：缩略、摘要档双击一张卡飞回 100%）：放得下就居中，放不下就左上角对齐、留一点边。
 */
export function cameraAtActualSize(rect: WorldRect, area: AreaSize): Camera {
  const margin = REVEAL_MARGIN_PX;
  const canFitWidth = rect.w + margin * BOTH_SIDES <= area.width;
  const canFitHeight = rect.h + margin * BOTH_SIDES <= area.height;
  return {
    x: canFitWidth ? rect.x + rect.w / BOTH_SIDES - area.width / BOTH_SIDES : rect.x - margin,
    y: canFitHeight ? rect.y + rect.h / BOTH_SIDES - area.height / BOTH_SIDES : rect.y - margin,
    zoom: ACTUAL_SIZE,
  };
}

/**
 * 把一张卡露出来要飞到的镜头（需求 0190，设计第 3.1 节）：缩得看不清（「照常」档以下）就回 100%、把卡摆在正中；
 * 不然挪最少的距离把它整个露出来，四边留 28 像素；已经整个看得见就是原来那个镜头对象。
 */
export function cameraRevealing(camera: Camera, rect: WorldRect, area: AreaSize): Camera {
  if (camera.zoom < READABLE_ZOOM - EPSILON) {
    return cameraAtActualSize(rect, area);
  }
  return cameraShowing(camera, rect, area);
}

/** 一张卡露在视口里的部分占它自己多大（0～1）：边缘提示看它撤不撤（需求 0190）。 */
export function visibleShareOf(camera: Camera, rect: WorldRect, area: AreaSize): number {
  const { viewport } = canvasViewOf(camera, area);
  const width = Math.min(rect.x + rect.w, viewport.x + viewport.w) - Math.max(rect.x, viewport.x);
  const height = Math.min(rect.y + rect.h, viewport.y + viewport.h) - Math.max(rect.y, viewport.y);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  return (width * height) / (rect.w * rect.h);
}

// 看全部、对准当前卡时四边留这么多（屏幕像素）（设计第 3.6 节）
const FIT_MARGIN_PX = 48;

/**
 * 把 `rects` 全部框进画布区的镜头（需求 0191：⇧⌘1 看全部、⇧⌘2 对准当前卡）：四边留 48 像素，居中；缩放最大 100%、
 * 最小 10%（框不下时以中心对齐）。没有矩形就是 `undefined`。
 */
export function cameraFitting(rects: readonly WorldRect[], area: AreaSize): Camera | undefined {
  const bounds = boundsOf(rects);
  if (bounds === undefined) {
    return undefined;
  }
  const room = {
    width: Math.max(1, area.width - FIT_MARGIN_PX * BOTH_SIDES),
    height: Math.max(1, area.height - FIT_MARGIN_PX * BOTH_SIDES),
  };
  const fit = Math.min(room.width / bounds.w, room.height / bounds.h);
  const zoom = Math.min(ACTUAL_SIZE, Math.max(ZOOM_MIN, fit));
  const center = { x: bounds.x + bounds.w / BOTH_SIDES, y: bounds.y + bounds.h / BOTH_SIDES };
  return cameraCenteredOn({ x: 0, y: 0, zoom }, center, area);
}

/** 缩放不变、让眼前这一块的中心对着世界里的 `point` 的镜头（需求 0191：小地图上点空处、按住拖）。 */
export function cameraCenteredOn(camera: Camera, point: WorldPoint, area: AreaSize): Camera {
  const { zoom } = camera;
  return {
    x: point.x - area.width / BOTH_SIDES / zoom,
    y: point.y - area.height / BOTH_SIDES / zoom,
    zoom,
  };
}

// 镜头飞过去（设计第 3.1 节）：320 毫秒起、越远越长、最长 560 毫秒，缓动 easeInOutCubic
const MIN_FLIGHT_MS = 320;
const MAX_FLIGHT_MS = 560;
// 每飞过一屏（画布区对角线那么长）多用这么久
const MS_PER_SCREEN = 120;
const CUBIC = 3;
const FOUR = 4;

/** easeInOutCubic：起步、到站都慢，中间快（需求 0190）。 */
export function easeInOutCubic(progress: number): number {
  if (progress < 1 / BOTH_SIDES) {
    return FOUR * progress ** CUBIC;
  }
  return 1 - (-BOTH_SIDES * progress + BOTH_SIDES) ** CUBIC / BOTH_SIDES;
}

/** 镜头飞多久（需求 0190）：按镜头挪过的屏幕距离（以画布区对角线为一屏）算，夹在 320～560 毫秒。 */
export function flightDurationOf(from: Camera, to: Camera, area: AreaSize): number {
  const distance = Math.hypot((to.x - from.x) * from.zoom, (to.y - from.y) * from.zoom);
  const screens = distance / Math.max(1, Math.hypot(area.width, area.height));
  return Math.min(MAX_FLIGHT_MS, MIN_FLIGHT_MS + screens * MS_PER_SCREEN);
}

/** 一趟镜头飞行：从哪到哪、画布区多大。 */
export interface CameraFlight {
  readonly from: Camera;
  readonly to: Camera;
  readonly area: AreaSize;
}

/**
 * 飞到一半（`progress` 0～1）的镜头（需求 0189、0190）：缩放按对数插（每一段缩的倍数一样，不会前段缩得快、后段慢），
 * 位置按「画布区正中对着的世界点」插，再换回左上角。两头原样给出起点、终点。
 */
export function cameraBetween(flight: CameraFlight, progress: number): Camera {
  const { from, to, area } = flight;
  if (progress <= 0) {
    return from;
  }
  if (progress >= 1) {
    return to;
  }
  const areaCenter = { x: area.width / BOTH_SIDES, y: area.height / BOTH_SIDES };
  const start = worldPointAt(from, areaCenter);
  const end = worldPointAt(to, areaCenter);
  const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * progress);
  const center = {
    x: start.x + (end.x - start.x) * progress,
    y: start.y + (end.y - start.y) * progress,
  };
  return cameraCenteredOn({ x: 0, y: 0, zoom }, center, area);
}
