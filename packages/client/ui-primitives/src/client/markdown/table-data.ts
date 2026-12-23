/** What a Markdown table holds: which columns are numbers or marks, and the numbers a chart can draw. */

/** A cell that is one number, with an optional sign, currency and unit. */
const NUMBER_CELL = /^([−+\-~≈]?)([¥$€£]?)(\d[\d,]*(?:\.\d+)?)\s*(%|[a-zA-Zμ]{1,5}|毫秒|秒|分|分钟|小时|天|行|个|次|倍|万|元)?$/u
const MARK_CELL = /^[✓✔✗✘×✅❌]$/u
/** An empty cell of a number column, as authors write it. */
const NO_VALUE = '—'
/** A cell no wider than this many full-width characters stays on one line. */
const SHORT_CELL_WIDTH = 14
const HALF_WIDTH = 0.55
const LAST_HALF_WIDTH_CODE = 255
/** Series of one chart that stay apart in color. */
const MAX_SERIES = 3
/** Slices a reader can still compare. */
const MAX_PIE_ROWS = 6
/** Bars that stay apart in a narrow card; a longer table is read as a line. */
const MAX_BAR_ROWS = 40

/** How a column is laid out: numbers to the right, marks in the middle, words as written. */
export type ColumnKind = 'number' | 'mark' | 'text'

/** The charts a table can turn into. */
export type ChartKind = 'bar' | 'line' | 'pie'

/** One table's numbers: a name per row and the number columns that share a unit. */
export interface TableChart {
  readonly labels: readonly string[]
  readonly unit: string
  readonly series: readonly { readonly name: string; readonly values: readonly number[] }[]
}

/**
 * The layout of one column.
 * @param cells - the column's texts, without its heading.
 * @returns its kind; a column with nothing in it is text.
 */
export function columnKind(cells: readonly string[]): ColumnKind {
  const filled = cells.filter(text => text !== '' && text !== NO_VALUE)
  if (filled.length === 0) return 'text'
  if (filled.every(text => NUMBER_CELL.test(text))) return 'number'
  return filled.every(text => MARK_CELL.test(text)) ? 'mark' : 'text'
}

/**
 * About how wide a text is.
 * @param text - the text.
 * @returns its width in full-width characters, so times the font size it is in pixels.
 */
export function textWidth(text: string): number {
  let width = 0
  for (const character of text) width += character.charCodeAt(0) > LAST_HALF_WIDTH_CODE ? 1 : HALF_WIDTH
  return width
}

/**
 * Whether a cell's text stays on one line.
 * @param text - the cell's text.
 * @returns whether it is short.
 */
export function isShortCell(text: string): boolean {
  return textWidth(text) <= SHORT_CELL_WIDTH
}

/** One number column, read cell by cell. */
interface NumberColumn {
  readonly name: string
  readonly values: readonly number[]
  readonly units: readonly string[]
}

function numberColumn(name: string, cells: readonly string[]): NumberColumn | undefined {
  const values: number[] = []
  const units: string[] = []
  for (const cell of cells) {
    const match = NUMBER_CELL.exec(cell)
    if (match === null) return undefined
    const [, sign = '', , digits = '', unit = ''] = match
    const size = Number(digits.replaceAll(',', ''))
    values.push(sign === '-' || sign === '−' ? -size : size)
    units.push(unit)
  }
  return { name, values, units }
}

/**
 * The numbers of a table that can be drawn: the first column names the rows, the number columns with the first one's
 * unit are the series. Different units never share a chart.
 * @param head - the heading texts.
 * @param rows - the cell texts, row by row.
 * @returns the chart's data; undefined when there is nothing to compare.
 */
export function tableChart(head: readonly string[], rows: readonly (readonly string[])[]): TableChart | undefined {
  const hasRowsToCompare = rows.length > 1 && rows.every(row => row.length === head.length)
  if (!hasRowsToCompare) return undefined
  const columns = head.slice(1).flatMap((name, index) => numberColumn(name, rows.map(row => row[index + 1] ?? '')) ?? [])
  const unit = columns[0]?.units[0]
  if (unit === undefined) return undefined
  const series = columns.filter(column => column.units.every(other => other === unit)).slice(0, MAX_SERIES)
  // Bars, lines and slices all start from zero.
  const isDrawable = series.length > 0 && series.every(column => column.values.every(value => value >= 0))
    && series.some(column => column.values.some(value => value > 0))
  if (!isDrawable) return undefined
  return { labels: rows.map(row => row[0] ?? ''), unit, series: series.map(({ name, values }) => ({ name, values })) }
}

/**
 * The charts that show a table's numbers fairly.
 * @param chart - the table's numbers.
 * @returns the kinds to offer; none without numbers.
 */
export function chartKinds(chart: TableChart | undefined): readonly ChartKind[] {
  if (chart === undefined) return []
  const rows = chart.labels.length
  if (rows > MAX_BAR_ROWS) return ['line']
  const hasOneWhole = chart.series.length === 1 && rows <= MAX_PIE_ROWS
  return hasOneWhole ? ['bar', 'line', 'pie'] : ['bar', 'line']
}
