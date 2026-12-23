/** A Markdown table's numbers as bars, lines or a pie. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ChartKind, TableChart as TableChartData } from './table-data.ts'
import css from './TableChart.module.css'

const HEIGHT = 220
const PAD = { top: 22, right: 8, bottom: 26, left: 44 }
const MAX_BAR_WIDTH = 24
const BAR_GAP = 2
/** Part of a row's band its bars take. */
const BAND_FILL = 0.6
const BAR_RADIUS = 4
const PIE_SIZE = 168
/** Slices with a color of their own; the rest are one gray slice. */
const COLORED_SLICES = 3
const GRID_STEPS = [0, 0.5, 1]
const ROUND_STEPS = [1, 2, 2.5, 5, 10]
const TOOLTIP_OFFSET = 12

const SERIES_CLASS = [css.first, css.second, css.third]

function formatNumber(value: number): string {
  return value.toLocaleString('en-US')
}

/** The first round number that holds every value. */
function roundedTop(max: number): number {
  const base = 10 ** Math.floor(Math.log10(max))
  return ROUND_STEPS.map(step => step * base).find(top => top >= max) ?? max
}

function barPath(x: number, y: number, width: number, height: number): string {
  const radius = Math.min(BAR_RADIUS, height, width / 2)
  const right = x + width
  const bottom = y + height
  return [
    ['M', x, bottom], ['V', y + radius], ['Q', x, y, x + radius, y], ['H', right - radius],
    ['Q', right, y, right, y + radius], ['V', bottom], ['Z'],
  ].map(([command, ...points]) => `${command}${points.join(' ')}`).join('')
}

/** Where a value and a row are drawn in a plot of one width. */
interface PlotScale {
  readonly top: number
  readonly band: number
  readonly bottom: number
  readonly y: (value: number) => number
  readonly middle: (row: number) => number
}

function plotScale(chart: TableChartData, width: number): PlotScale {
  const top = roundedTop(Math.max(...chart.series.flatMap(series => series.values)))
  const plotHeight = HEIGHT - PAD.top - PAD.bottom
  const band = (width - PAD.left - PAD.right) / chart.labels.length
  return {
    top, band, bottom: PAD.top + plotHeight,
    y: value => PAD.top + plotHeight * (1 - value / top),
    middle: row => PAD.left + band * (row + 0.5),
  }
}

function Bars({ chart, scale }: { chart: TableChartData; scale: PlotScale }): ReactNode {
  const count = chart.series.length
  const gaps = BAR_GAP * (count - 1)
  const barWidth = Math.min(MAX_BAR_WIDTH, (scale.band * BAND_FILL - gaps) / count)
  return chart.series.map((series, index) => (
    <g key={series.name} className={SERIES_CLASS[index]}>
      {series.values.map((value, row) => {
        const x = scale.middle(row) - (barWidth * count + gaps) / 2 + index * (barWidth + BAR_GAP)
        const y = scale.y(value)
        return (
          <g key={row}>
            <path className={css.fill} d={barPath(x, y, barWidth, scale.bottom - y)} />
            {count === 1 && (
              <text className={css.value} x={x + barWidth / 2} y={y - 6} textAnchor="middle">{formatNumber(value)}</text>
            )}
          </g>
        )
      })}
    </g>
  ))
}

function Lines({ chart, scale }: { chart: TableChartData; scale: PlotScale }): ReactNode {
  return chart.series.map((series, index) => (
    <g key={series.name} className={SERIES_CLASS[index]}>
      <path className={css.stroke} d={`M${series.values.map((value, row) => `${scale.middle(row)} ${scale.y(value)}`).join('L')}`} />
      {series.values.map((value, row) => (
        <circle key={row} className={css.point} cx={scale.middle(row)} cy={scale.y(value)} r="4" />
      ))}
    </g>
  ))
}

function Plot({ kind, chart, width }: { kind: 'bar' | 'line'; chart: TableChartData; width: number }): ReactNode {
  const [pointedRow, setPointedRow] = useState<number>()
  const scale = plotScale(chart, width)
  const isRightHalf = pointedRow !== undefined && scale.middle(pointedRow) > width / 2
  return (
    <>
      {chart.series.length > 1 && (
        <div className={css.legend}>
          {chart.series.map((series, index) => (
            <span key={series.name} className={SERIES_CLASS[index]}><i />{series.name}</span>
          ))}
        </div>
      )}
      <div className={css.plot}>
        <svg width={width} height={HEIGHT} onPointerLeave={() => { setPointedRow(undefined) }}>
          {GRID_STEPS.map((step) => {
            const y = scale.y(scale.top * step)
            return (
              <g key={step}>
                <line className={step === 0 ? css.axis : css.grid} x1={PAD.left} x2={width - PAD.right} y1={y} y2={y} />
                <text x={PAD.left - 8} y={y + 4} textAnchor="end">{formatNumber(scale.top * step)}</text>
              </g>
            )
          })}
          {chart.labels.map((label, row) => <text key={row} x={scale.middle(row)} y={HEIGHT - 8} textAnchor="middle">{label}</text>)}
          {kind === 'bar' ? <Bars chart={chart} scale={scale} /> : <Lines chart={chart} scale={scale} />}
          {chart.labels.map((_, row) => (
            <rect key={row} className={css.hit} data-row={row} x={PAD.left + scale.band * row} y={PAD.top}
              width={scale.band} height={scale.bottom - PAD.top} onPointerEnter={() => { setPointedRow(row) }} />
          ))}
        </svg>
        {pointedRow !== undefined && (
          <div className={css.tooltip} style={isRightHalf
            ? { right: width - scale.middle(pointedRow) + TOOLTIP_OFFSET }
            : { left: scale.middle(pointedRow) + TOOLTIP_OFFSET }}>
            <b>{chart.labels[pointedRow]}</b>
            {chart.series.map((series, index) => (
              <span key={series.name} className={SERIES_CLASS[index]}>
                <i />{series.name}<em>{formatNumber(series.values[pointedRow] ?? 0)} {chart.unit}</em>
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

interface PieSlice {
  readonly label: string
  readonly value: number
  readonly className: string | undefined
}

function pieSlices(chart: TableChartData, otherLabel: string): readonly PieSlice[] {
  const values = chart.series[0]?.values ?? []
  const slices = values.map((value, row) => ({ label: chart.labels[row] ?? '', value, className: SERIES_CLASS[row] }))
  const rest = slices.slice(COLORED_SLICES)
  const colored = slices.slice(0, COLORED_SLICES)
  const [onlyRest] = rest
  if (onlyRest === undefined) return colored
  const label = rest.length === 1 ? onlyRest.label : otherLabel
  return [...colored, { label, value: rest.reduce((sum, slice) => sum + slice.value, 0), className: css.other }]
}

function Pie({ chart, otherLabel }: { chart: TableChartData; otherLabel: string }): ReactNode {
  const slices = pieSlices(chart, otherLabel)
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const radius = PIE_SIZE / 2
  const pointAt = (part: number): string => {
    const angle = part * Math.PI * 2 - Math.PI / 2
    return `${radius + radius * Math.cos(angle)} ${radius + radius * Math.sin(angle)}`
  }
  let drawn = 0
  return (
    <div className={css.pie}>
      <svg width={PIE_SIZE} height={PIE_SIZE}>
        {slices.map((slice) => {
          const start = drawn / total
          drawn += slice.value
          const end = drawn / total
          // An arc from a point to itself draws nothing.
          if (end - start === 1) return <circle key={slice.label} className={slice.className} cx={radius} cy={radius} r={radius} />
          const isLargeArc = end - start > 0.5 ? 1 : 0
          const arc = `A${radius} ${radius} 0 ${isLargeArc} 1 ${pointAt(end)}`
          return <path key={slice.label} className={slice.className} d={`M${radius} ${radius}L${pointAt(start)}${arc}Z`} />
        })}
      </svg>
      <dl>
        {slices.map(slice => (
          <div key={slice.label} className={slice.className}>
            <dt><i />{slice.label}</dt>
            <dd>{formatNumber(slice.value)} {chart.unit}</dd>
            <dd>{Math.round((slice.value / total) * 100)}%</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/**
 * Draw a table's numbers in the width the table had.
 * @param props.kind - which chart.
 * @param props.chart - the numbers.
 * @param props.otherLabel - the word for the slices that share the gray.
 * @returns the chart.
 */
export function TableChart({ kind, chart, otherLabel }: { kind: ChartKind; chart: TableChartData; otherLabel: string }): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = root.current
    /* v8 ignore next -- React attaches the host ref before running layout effects. */
    if (element === null) return
    const measure = (): void => { setWidth(element.clientWidth) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [])
  return (
    <div ref={root} className={css.chart} data-table-chart={kind}>
      {kind === 'pie' && <Pie chart={chart} otherLabel={otherLabel} />}
      {kind !== 'pie' && width > 0 && <Plot kind={kind} chart={chart} width={width} />}
    </div>
  )
}
