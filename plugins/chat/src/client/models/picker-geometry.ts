/** 一行在它那一栏列表里的位置。 */
interface RowBox {
  readonly top: number;
  readonly height: number;
  readonly isSelected: boolean;
}

/** 量出来的一栏列表：在弹层里的位置、滚到哪、里面的行。 */
export interface ColumnBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly rows: readonly RowBox[];
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 相邻两栏之间的线：`path` 连着选中的两行，`fan` 是从左边选中的那一行到右边别的行的淡线。 */
export interface ColumnLink {
  readonly lit: { readonly path: string; readonly from: Point; readonly to: Point } | null;
  readonly fan: readonly string[];
}

/** 一栏里跟着内容变的样子：选中那一行的底在哪，上下边缘渐隐多宽。 */
export interface ColumnLook {
  readonly highlight: { readonly top: number; readonly height: number } | null;
  readonly fadeTop: number;
  readonly fadeBottom: number;
}

const FADE = 20;
const HIDDEN_EDGE = 8;
const INSET = 2;
const PULL = 0.6;
const HALF = 0.5;

/** 选中那一行的底、上下边缘的渐隐，见 {@link ColumnLook}。 */
export function columnLookOf(column: ColumnBox): ColumnLook {
  const selected = column.rows.find((row) => row.isSelected);
  const below = column.scrollHeight - column.height - column.scrollTop;
  return {
    highlight: selected === undefined ? null : { top: selected.top, height: selected.height },
    fadeTop: Math.min(FADE, Math.max(0, column.scrollTop)),
    fadeBottom: Math.min(FADE, Math.max(0, below)),
  };
}

// 滚到列表外面的行不连线
function middleOf(column: ColumnBox, row: RowBox | undefined): number | null {
  if (row === undefined) {
    return null;
  }
  const inList = row.top + row.height * HALF - column.scrollTop;
  const isVisible = inList >= HIDDEN_EDGE && inList <= column.height - HIDDEN_EDGE;
  return isVisible ? column.top + inList : null;
}

function curve(from: Point, to: Point): string {
  const pull = (to.x - from.x) * PULL;
  return `M ${from.x} ${from.y} C ${from.x + pull} ${from.y}, ${to.x - pull} ${to.y}, ${to.x} ${to.y}`;
}

/** 左右相邻两栏之间的线，见 {@link ColumnLink}。 */
export function columnLinkOf(left: ColumnBox, right: ColumnBox): ColumnLink {
  const fromY = middleOf(
    left,
    left.rows.find((row) => row.isSelected),
  );
  if (fromY === null) {
    return { lit: null, fan: [] };
  }
  const from = { x: left.left + left.width - INSET, y: fromY };
  const ends = right.rows.flatMap((row) => {
    const y = middleOf(right, row);
    return y === null ? [] : [{ isSelected: row.isSelected, to: { x: right.left + INSET, y } }];
  });
  const selected = ends.find((end) => end.isSelected);
  return {
    lit: selected === undefined ? null : { path: curve(from, selected.to), from, to: selected.to },
    fan: ends.filter((end) => !end.isSelected).map((end) => curve(from, end.to)),
  };
}
