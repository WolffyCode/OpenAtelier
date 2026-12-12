// 窗口里的几何：贴着哪条边、一块多大、四边各让多少（需求 0195、0264）。不带 DOM，模型和内核页面侧服务的接口都能用，
// 所以放 sdk（需求 0269）。进了 sdk 就是插件接口的一部分：只加不改。

/** 一条贴着的窗口边。贴左右两边的竖着摆。 */
export type WindowEdge = 'top' | 'bottom' | 'left' | 'right';

/** 一块矩形：左上角和宽高，单位是像素。坐标系由用它的地方定，字段名或注释里写明。 */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 一块的宽高，单位是像素。 */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** 一个框四边各往里让多少。 */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** 四边都不让。 */
export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** 让开贴边那一条，顶上再至少让开红绿灯那一条（`bandTop`）：放大的卡、开着的设置页都照这个让。 */
export function clearOfControlsBand(insets: Insets, bandTop: number): Insets {
  return { ...insets, top: Math.max(insets.top, bandTop) };
}
