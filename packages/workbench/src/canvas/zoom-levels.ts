import { zoomCameraAt, ZOOM_MAX, ZOOM_MIN } from '@openatelier/client-core';
import type { CanvasEnvironment } from './canvas-environment.ts';

/**
 * 缩放的三档（需求 0189，设计第 3.4 节）：
 * - `full` 照常：卡里的内容照常点、打字、滚动。
 * - `glance` 缩略：内容照常画，但不接鼠标键盘；按住卡上哪里都能拖，双击飞回 100%。
 * - `summary` 摘要：内容藏起来，换成摘要面（类型色条、页签图标、名字、未保存的点）。
 */
export type ZoomTier = 'full' | 'glance' | 'summary';

/**
 * 「照常」档的下限：14 像素的正文缩到约 8.4 像素，再小就读不了了（OpenCove 点远景方块也是飞到至少 0.6，
 * `opencove@9860525d:…/view/canvasLod.ts:13`）。镜头跟到一张卡时比它小就先回 100%（0190）也看它。
 */
export const READABLE_ZOOM = 0.6;
/** 「摘要」档的上限：低于它只画摘要面（Heptabase 低于 30% 只显示标题，OpenCove ≤ 0.25 进远景）。 */
export const SUMMARY_ZOOM = 0.3;
// 往回换档要多过这么多才换，停在边上不来回闪（照 OpenCove 0.25 进、0.28 出）
const TIER_BAND = 0.03;
// 浮点误差：0.6 乘除几次以后可能是 0.5999999
const EPSILON = 1e-6;

// ⌘= ⌘- 按档跳的那几档（设计第 3.4 节）：10%、25%～150% 每 25% 一档、200%
const QUARTER = 0.25;
const QUARTER_STEP_COUNT = 6;
const ZOOM_STEPS: readonly number[] = [
  ZOOM_MIN,
  ...Array.from({ length: QUARTER_STEP_COUNT }, (_, index) => (index + 1) * QUARTER),
  ZOOM_MAX,
];

/**
 * 这个缩放比例在哪一档。带迟滞：往下按阈值换，往回要多过 {@link TIER_BAND} 才换，`previous` 是此刻在哪一档。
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

const ACTUAL_SIZE = 1;
const HALF = 2;

/** 缩放菜单和 ⌘= ⌘- ⌘0 的三条：各把此刻的缩放比例换成多少。 */
export const ZOOM_COMMANDS = {
  zoomIn: (zoom: number) => nextZoomStep(zoom, 1),
  zoomOut: (zoom: number) => nextZoomStep(zoom, -1),
  zoomReset: () => ACTUAL_SIZE,
} as const;

/** 缩放菜单和快捷键的一条：名字就是外壳快捷键的名字。 */
export type ZoomCommand = keyof typeof ZOOM_COMMANDS;

/**
 * 以画布区正中为中心缩放（需求 0189）。一下就到，不飞：连按几下要一档一档地跳，飞到半路再按会从半路那个比例算下一档。
 * 放大着一张卡时不缩放（设计第 3.6 节）。
 */
export function zoomAroundCenter(environment: CanvasEnvironment, command: ZoomCommand): void {
  const { canvas, camera, areaSize } = environment;
  if (canvas.getState().maximizedCardId !== null) {
    return;
  }
  const current = camera.get();
  const center = { x: areaSize.width / HALF, y: areaSize.height / HALF };
  camera.set(zoomCameraAt(current, center, ZOOM_COMMANDS[command](current.zoom)));
}
