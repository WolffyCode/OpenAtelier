/** 画布的行数：画布高 16 行，行高随窗口高度变。卡片的 `defaultSize.h` 不能超过它。 */
export const GRID_ROWS = 16;

/** 卡片的最小尺寸：4 列 × 3 行。 */
export const MIN_CARD_SIZE: GridSize = { w: 4, h: 3 };

/** 以网格为单位的尺寸：`w` 是列数，`h` 是行数。 */
export interface GridSize {
  readonly w: number;
  readonly h: number;
}

/**
 * 检查新建时想要的大小。卡片类型和组件用同一条规矩。
 * @throws 不是整数、小于最小尺寸或高过画布时，错误信息里带上用在哪（`usage`）
 */
export function assertDefaultSize({ w, h }: GridSize, usage: string): void {
  const isTooSmall = w < MIN_CARD_SIZE.w || h < MIN_CARD_SIZE.h;
  const isTooTall = h > GRID_ROWS;
  if (isTooSmall || isTooTall || !Number.isInteger(w) || !Number.isInteger(h)) {
    throw new Error(
      `${usage} 的 defaultSize 要是整数，至少 ${MIN_CARD_SIZE.w} 列 × ${MIN_CARD_SIZE.h} 行，最多 ${GRID_ROWS} 行`,
    );
  }
}
