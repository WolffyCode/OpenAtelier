import { axisTicks, type ChartGroup } from './table-data.ts';

/** 图里放内容的区域：左边留给刻度，右边留给线尾的名字，下面留给横轴。 */
export interface ChartFrame {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** 一根柱子：从 0 那条线长到数值。 */
interface ChartBar {
  readonly seriesIndex: number;
  readonly rowIndex: number;
  readonly path: string;
}

/** 算好位置的一张图。 */
export interface ChartLayout {
  readonly ticks: readonly { readonly value: number; readonly y: number }[];
  /** 每一行在横轴上的中心。 */
  readonly columns: readonly number[];
  /** 横轴上写得下的那几行；挤了就隔几行写一个。 */
  readonly labelledRows: readonly number[];
  /** 每个系列的折线，和每个点的高度。 */
  readonly lines: readonly { readonly path: string; readonly ys: readonly number[] }[];
  readonly bars: readonly ChartBar[];
}

const MIN_LABEL_WIDTH = 58;
const MAX_BAR_WIDTH = 18;
const BAND_SHARE = 0.72;
const BAR_GAP = 2;
const BAR_RADIUS = 4;
const HALF = 0.5;

// 柱子的头是圆角，根贴着 0 那条线；朝下的倒过来
function barPath(box: { left: number; width: number; base: number; end: number }): string {
  const { left, width, base, end } = box;
  const right = left + width;
  const radius = Math.min(BAR_RADIUS, width * HALF, Math.abs(base - end));
  const shoulder = end < base ? end + radius : end - radius;
  return [
    `M${left} ${base}V${shoulder}Q${left} ${end} ${left + radius} ${end}`,
    `H${right - radius}Q${right} ${end} ${right} ${shoulder}V${base}Z`,
  ].join('');
}

/** 排一张图：刻度、横轴、折线、柱子的位置。 */
export function chartLayoutOf(group: ChartGroup, rowCount: number, frame: ChartFrame): ChartLayout {
  const values = axisTicks(group.series.flatMap((series) => series.values));
  const low = values[0] ?? 0;
  const high = values.at(-1) ?? 0;
  const plotHeight = frame.height - frame.top - frame.bottom;
  const yOf = (value: number) => frame.top + plotHeight * (1 - (value - low) / (high - low || 1));
  const band = Math.max(0, frame.width - frame.left - frame.right) / Math.max(1, rowCount);
  const columns = Array.from(
    { length: rowCount },
    (_row, index) => frame.left + band * (index + HALF),
  );
  const labelEvery = Math.max(1, Math.ceil(MIN_LABEL_WIDTH / Math.max(1, band)));
  const seriesCount = Math.max(1, group.series.length);
  const barWidth = Math.max(
    1,
    Math.min(MAX_BAR_WIDTH, (band * BAND_SHARE) / seriesCount - BAR_GAP),
  );
  const groupWidth = seriesCount * (barWidth + BAR_GAP) - BAR_GAP;
  return {
    ticks: values.map((value) => ({ value, y: yOf(value) })),
    columns,
    labelledRows: columns.map((_x, index) => index).filter((index) => index % labelEvery === 0),
    lines: group.series.map((series) => {
      const ys = series.values.map(yOf);
      const points = ys.map((y, index) => `${columns[index] ?? 0} ${y}`);
      return { path: `M${points.join('L')}`, ys };
    }),
    bars: group.series.flatMap((series, seriesIndex) =>
      series.values.map((value, rowIndex) => {
        const start = (columns[rowIndex] ?? 0) - groupWidth * HALF;
        const left = start + seriesIndex * (barWidth + BAR_GAP);
        const path = barPath({ left, width: barWidth, base: yOf(0), end: yOf(value) });
        return { seriesIndex, rowIndex, path };
      }),
    ),
  };
}

/** 指针在横向 `x` 时最近的是第几行。 */
export function nearestRow(columns: readonly number[], x: number): number {
  return columns.reduce(
    (best, column, index) =>
      Math.abs(column - x) < Math.abs((columns[best] ?? 0) - x) ? index : best,
    0,
  );
}

/** 线尾的名字从上到下错开，挨得太近的往下推，最下面的不出界。 */
export function spreadLabels(
  ys: readonly number[],
  gap: number,
  bottom: number,
): readonly number[] {
  const order = ys.map((_y, index) => index).toSorted((a, b) => (ys[a] ?? 0) - (ys[b] ?? 0));
  const placed = [...ys];
  let previous = Number.NEGATIVE_INFINITY;
  for (const index of order) {
    previous = Math.max(ys[index] ?? 0, previous + gap);
    placed[index] = previous;
  }
  let limit = bottom;
  for (const index of order.toReversed()) {
    placed[index] = Math.min(placed[index] ?? 0, limit);
    limit = (placed[index] ?? 0) - gap;
  }
  return placed;
}
