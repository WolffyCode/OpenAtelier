/** 按哪一列排、往哪个方向。 */
export interface TableSort {
  readonly column: number;
  readonly direction: 'ascending' | 'descending';
}

/** 图上的一条线、一组柱子：列名和每一行的数值。 */
export interface ChartSeries {
  readonly name: string;
  readonly values: readonly number[];
}

/** 单位相同、能画在同一根轴上的几列。 */
export interface ChartGroup {
  /** 没写单位为空字符串。 */
  readonly unit: string;
  readonly series: readonly ChartSeries[];
}

/** 一张表格的纯文字：表头和每一行。 */
export interface TableText {
  readonly head: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

interface Amount {
  readonly value: number;
  readonly unit: string;
}

const AMOUNT =
  /^(?<sign>[+\-−]?)\s*(?<currency>[$¥€£]?)(?<digits>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)\s*(?<unit>%|[A-Za-zµ°][A-Za-z/]{0,7}|[一-鿿]{1,2})?$/u;
const MISSING = new Set(['', '-', '–', '—', 'N/A', 'n/a']);
const MIN_CHART_ROWS = 2;
const MAX_CHART_ROWS = 50;
const MAX_CHART_SERIES = 6;
const TICKS = 4;
const DECIMAL = 10;
// 刻度之间的距离取这几个数乘十的幂，读起来整齐
const NICE_STEPS = '1 2 2.5 5 10'.split(' ').map(Number);

function amountOf(text: string): Amount | null {
  const groups = AMOUNT.exec(text.trim())?.groups;
  if (groups === undefined) {
    return null;
  }
  const value = Number((groups['digits'] ?? '').replaceAll(',', ''));
  const isNegative = groups['sign'] === '-' || groups['sign'] === '−';
  const unit = groups['unit'] ?? groups['currency'] ?? '';
  return { value: isNegative ? -value : value, unit };
}

/** 一列是不是数字：有内容的每一格都是数，至少有一格有内容。 */
export function isNumericColumn(table: TableText, column: number): boolean {
  const cells = table.rows.map((row) => (row[column] ?? '').trim());
  const filled = cells.filter((cell) => !MISSING.has(cell));
  return filled.length > 0 && filled.every((cell) => amountOf(cell) !== null);
}

/** 点了一列的表头以后怎么排：先从小到大，再点反过来，第三次回到原样（`null`）。 */
export function nextSort(sort: TableSort | null, column: number): TableSort | null {
  if (sort?.column !== column) {
    return { column, direction: 'ascending' };
  }
  return sort.direction === 'ascending' ? { column, direction: 'descending' } : null;
}

/** 排好以后每一行原来是第几行：数字列按数值，别的按文字；空的总在最后。 */
export function sortedRowIndexes(table: TableText, sort: TableSort | null): readonly number[] {
  const indexes = table.rows.map((_row, index) => index);
  if (sort === null) {
    return indexes;
  }
  const isNumeric = isNumericColumn(table, sort.column);
  const cellOf = (index: number) => (table.rows[index]?.[sort.column] ?? '').trim();
  const sign = sort.direction === 'ascending' ? 1 : -1;
  const compare = (left: string, right: string) =>
    isNumeric
      ? (amountOf(left)?.value ?? 0) - (amountOf(right)?.value ?? 0)
      : left.localeCompare(right, 'zh-CN', { numeric: true });
  const filled = indexes.filter((index) => !MISSING.has(cellOf(index)));
  const missing = indexes.filter((index) => MISSING.has(cellOf(index)));
  return [...filled.toSorted((a, b) => sign * compare(cellOf(a), cellOf(b))), ...missing];
}

// 一列的数值和单位：有空格、单位不一致的不能画
function seriesOf(table: TableText, column: number): { series: ChartSeries; unit: string } | null {
  const amounts = table.rows.map((row) => amountOf(row[column] ?? ''));
  const [first] = amounts;
  if (first === undefined || first === null) {
    return null;
  }
  const isUniform = amounts.every((amount) => amount?.unit === first.unit);
  if (!isUniform) {
    return null;
  }
  const values = amounts.map((amount) => amount?.value ?? 0);
  return { series: { name: table.head[column] ?? '', values }, unit: first.unit };
}

/**
 * 表格能画成的图：第一列是名字，后面的数字列按单位分组，一组一根轴（毫秒和百分比画在一起会误导）。
 * 行数不在 2～50、没有数字列、数字列超过 6 列时返回空数组。
 */
export function chartGroupsOf(table: TableText): readonly ChartGroup[] {
  const isRowCountFit = table.rows.length >= MIN_CHART_ROWS && table.rows.length <= MAX_CHART_ROWS;
  if (!isRowCountFit) {
    return [];
  }
  const columns = table.head.slice(1).flatMap((_name, index) => seriesOf(table, index + 1) ?? []);
  if (columns.length > MAX_CHART_SERIES) {
    return [];
  }
  const units = [...new Set(columns.map((column) => column.unit))];
  return units.map((unit) => ({
    unit,
    series: columns.filter((column) => column.unit === unit).map((column) => column.series),
  }));
}

/** 数轴上的刻度，从小到大，两头包住所有的值；柱子要从 0 长出来，所以总含 0。 */
export function axisTicks(values: readonly number[]): readonly number[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const rawStep = (high - low || 1) / TICKS;
  const magnitude = DECIMAL ** Math.floor(Math.log10(rawStep));
  const nice = NICE_STEPS.find((step) => step * magnitude >= rawStep) ?? DECIMAL;
  const step = nice * magnitude;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  // 乘出来的小数带误差（0.30000000000000004），按步长的精度收掉
  const decimals = Math.max(0, 1 - Math.floor(Math.log10(step)));
  return Array.from({ length: last - first + 1 }, (_tick, index) =>
    Number(((first + index) * step).toFixed(decimals)),
  );
}
