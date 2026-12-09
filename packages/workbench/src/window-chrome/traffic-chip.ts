import type { IslandInsets } from '../island/island-geometry.ts';

// 左上角红绿灯那块的尺寸（需求 0197，设计第 10.3 节）：只算数，浮岛、放大的卡、画布的「一屏」都要让开它

/** 红绿灯那块：离窗口左、上各 12，76 × 32；红绿灯（三个 14 见方、隔 9）在里面居中，见 apps/desktop/src/main.ts。 */
export const TRAFFIC_CHIP = { left: 12, top: 12, width: 76, height: 32 } as const;

// 浮岛离它这么远，照原型的 --tlLeft（96 = 12 + 76 + 8）
const CHIP_GAP = 8;
// 那块下边再留一个卡片的缝
const BAND_GAP = 12;

/** 浮岛贴到左上角附近时要让开的那一角：贴上边时从它右边再隔 8 开始，贴左边时从它下边再隔 8 开始。 */
export const TRAFFIC_CHIP_CORNER = {
  width: TRAFFIC_CHIP.left + TRAFFIC_CHIP.width + CHIP_GAP,
  height: TRAFFIC_CHIP.top + TRAFFIC_CHIP.height + CHIP_GAP,
} as const;

/** 红绿灯那一条有多高（56）：放大的卡让开它，新开卡的「一屏」从它下面算（设计第 10.5 节第 7、13 条）。 */
export const TRAFFIC_BAND = TRAFFIC_CHIP.top + TRAFFIC_CHIP.height + BAND_GAP;

/** 让开浮岛那一条，顶上再至少让开红绿灯那一条（`bandTop`，没有红绿灯是 0）：放大的卡、开着的设置页都照这个让。 */
export function clearOfTrafficBand(insets: IslandInsets, bandTop: number): IslandInsets {
  return { ...insets, top: Math.max(insets.top, bandTop) };
}
