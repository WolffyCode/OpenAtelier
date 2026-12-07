// 行高固定，按滚动位置直接算出画哪几行，不用量每一行：5 万行也只画屏幕里的几十行
import { ancestorIndexes, type TreeRow } from './tree-rows.ts';

/** 一行的高度（照 VS Code 的资源管理器）。 */
export const ROW_HEIGHT = 22;
/** 滚动时贴在顶上的上级文件夹最多几层。 */
export const MAX_STICKY_ROWS = 5;

// 看得见的范围上下多画几行，滚得快时边上不露白
const OVERSCAN_ROWS = 8;

/** 滚动区域：滚到哪、看得见多高。 */
export interface Viewport {
  readonly scrollTop: number;
  readonly height: number;
}

/** 要画的行：从 `first` 到 `end`（不含），以及整个列表的高度。 */
export interface RowRange {
  readonly first: number;
  readonly end: number;
  readonly totalHeight: number;
}

/** 要画哪几行。 */
export function rowsInView(rowCount: number, viewport: Viewport): RowRange {
  const firstShown = Math.floor(viewport.scrollTop / ROW_HEIGHT);
  const endShown = Math.ceil((viewport.scrollTop + viewport.height) / ROW_HEIGHT);
  return {
    first: Math.max(0, Math.min(rowCount, firstShown - OVERSCAN_ROWS)),
    end: Math.min(rowCount, endShown + OVERSCAN_ROWS),
    totalHeight: rowCount * ROW_HEIGHT,
  };
}

/**
 * 把第 `index` 行滚进视野要滚到哪：已经整个看得见就不动，在上面就贴顶（让出贴在顶上的那几层），在下面就贴底。
 */
export function scrollTopToReveal(
  index: number,
  viewport: Viewport & { readonly stickyCount: number },
): number {
  const rowTop = index * ROW_HEIGHT;
  const rowBottom = rowTop + ROW_HEIGHT;
  const visibleTop = viewport.scrollTop + viewport.stickyCount * ROW_HEIGHT;
  if (rowTop < visibleTop) {
    return Math.max(0, rowTop - viewport.stickyCount * ROW_HEIGHT);
  }
  if (rowBottom > viewport.scrollTop + viewport.height) {
    return rowBottom - viewport.height;
  }
  return viewport.scrollTop;
}

function stickyFor(rows: readonly TreeRow[], probe: number, first: number): number[] {
  return ancestorIndexes(rows, probe).filter((index) => index < first);
}

/**
 * 滚动时贴在顶上的上级文件夹（行的位置，从外到里）：贴着的那几层盖住的行下面，第一行的各级上级里已经滚出去的那些。
 * 超过 {@link MAX_STICKY_ROWS} 层时留最里面的几层。
 */
export function stickyRows(rows: readonly TreeRow[], scrollTop: number): number[] {
  const first = Math.floor(scrollTop / ROW_HEIGHT);
  if (first <= 0 || first >= rows.length) {
    return [];
  }
  // 贴上去的几层会盖住下面的行，要看的是被盖住的下一行的上级；层数稳定下来为止，最多走几步
  let chain = stickyFor(rows, first, first);
  for (let step = 0; step < MAX_STICKY_ROWS; step += 1) {
    const probe = Math.min(rows.length - 1, first + Math.min(chain.length, MAX_STICKY_ROWS));
    const next = stickyFor(rows, probe, first);
    if (next.length === chain.length) {
      break;
    }
    chain = next;
  }
  return chain.slice(-MAX_STICKY_ROWS);
}
