/** 画布的行数：画布高 16 行，行高随窗口高度变。卡片的 `defaultSize.h` 不能超过它。 */
export const GRID_ROWS = 16;

/** 卡片的最小尺寸：4 列 × 3 行。 */
export const MIN_CARD_SIZE: GridSize = { w: 4, h: 3 };

/** 以网格为单位的尺寸：`w` 是列数，`h` 是行数。 */
export interface GridSize {
  readonly w: number;
  readonly h: number;
}
