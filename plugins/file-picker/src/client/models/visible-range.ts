// 2 万项的目录也只画看得见的那几十行、几十格：行高、格子大小固定，按滚动位置直接算，不用量每一项

/** 列表一行的高度。 */
export const LIST_ROW_HEIGHT = 24;
/** 图标视图一格的宽度。 */
export const TILE_WIDTH = 100;
/** 图标视图一格的高度。 */
export const TILE_HEIGHT = 112;

// 看得见的范围之外多画几行，滚得快时边上不露白
const LIST_OVERSCAN_ROWS = 8;
const GRID_OVERSCAN_ROWS = 2;

/** 滚动区域：滚到哪、能放多宽多高（扣掉内边距以后的）。 */
export interface Viewport {
  readonly scrollTop: number;
  readonly width: number;
  readonly height: number;
}

/** 列表要画的行：从 `first` 到 `end`（不含），以及整个列表的高度。 */
export interface RowRange {
  readonly first: number;
  readonly end: number;
  readonly totalHeight: number;
}

/** 图标视图要画的格子：一行几格，从第 `firstItem` 项到 `endItem` 项（不含），以及整个网格的高度。 */
export interface GridRange {
  readonly columns: number;
  readonly firstItem: number;
  readonly endItem: number;
  readonly totalHeight: number;
}

function rowsInView(
  rowCount: number,
  viewport: Viewport,
  layout: { readonly rowHeight: number; readonly overscan: number },
): { first: number; end: number } {
  const firstShown = Math.floor(viewport.scrollTop / layout.rowHeight);
  const endShown = Math.ceil((viewport.scrollTop + viewport.height) / layout.rowHeight);
  return {
    first: Math.max(0, Math.min(rowCount, firstShown - layout.overscan)),
    end: Math.min(rowCount, endShown + layout.overscan),
  };
}

/** 列表里要画哪几行。 */
export function listRowsInView(rowCount: number, viewport: Viewport): RowRange {
  const layout = { rowHeight: LIST_ROW_HEIGHT, overscan: LIST_OVERSCAN_ROWS };
  return { ...rowsInView(rowCount, viewport, layout), totalHeight: rowCount * LIST_ROW_HEIGHT };
}

/** 图标视图一行放几格，要画哪几格；放不下一格时也放 1 格。窗口变宽变窄时重算。 */
export function gridInView(itemCount: number, viewport: Viewport): GridRange {
  const columns = Math.max(1, Math.floor(viewport.width / TILE_WIDTH));
  const rowCount = Math.ceil(itemCount / columns);
  const rows = rowsInView(rowCount, viewport, {
    rowHeight: TILE_HEIGHT,
    overscan: GRID_OVERSCAN_ROWS,
  });
  return {
    columns,
    firstItem: rows.first * columns,
    endItem: Math.min(itemCount, rows.end * columns),
    totalHeight: rowCount * TILE_HEIGHT,
  };
}

/**
 * 把第 `index` 行滚进视野要滚到哪：已经整个看得见就不动，在上面就贴顶，在下面就贴底。
 * 图标视图按格子所在的那一行算，`height` 传格子的高度。
 */
export function scrollTopToRevealRow(
  row: { readonly index: number; readonly height: number },
  viewport: Viewport,
): number {
  const rowTop = row.index * row.height;
  const rowBottom = rowTop + row.height;
  if (rowTop < viewport.scrollTop) {
    return rowTop;
  }
  if (rowBottom > viewport.scrollTop + viewport.height) {
    return rowBottom - viewport.height;
  }
  return viewport.scrollTop;
}
