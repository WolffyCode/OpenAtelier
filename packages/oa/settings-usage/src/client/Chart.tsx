/** The columns: an hour, a day or a week each, split by CLI, provider or model. @module */
import { type CSSProperties, useCallback } from 'react'
import { SettingsTabs } from '@openatelier/settings/client/parts'
import type { Dimension, Measure, UsageChart, UsageColumn, UsageQuery } from '../types.ts'
import { Hint, usePointed } from './Hint.tsx'
import type { PartProps } from './part-props.ts'
import { inCurrency } from './words.ts'
import css from './Usage.module.css'

/** So many names fit under the columns. */
const MOST_TICKS = 7
/** Up to so many columns each has its name. */
const ALL_TICKS = 10
const TICK_HOURS = 6
/** The heights an axis ends at, times a power of ten. */
const ROUND_TOPS = [1, 1.5, 2, 3, 4, 5, 8, 10]
const LINES = [0, 0.5, 1]
const DIMENSIONS: readonly Dimension[] = ['cli', 'house', 'model']
const MEASURES: readonly Measure[] = ['tokens', 'cost']
/** The rest is drawn together, under no key. */
const REST = ''

/**
 * Give what is drawn below its color, as `--usage-color`.
 * @param color - a place among the seven; undefined for the grey of the rest.
 * @returns the style.
 */
export function seriesStyle(color: number | undefined): CSSProperties {
  return { '--usage-color': `var(--oa-chart-${color === undefined ? 'rest' : String(color + 1)})` } as CSSProperties
}

function roundTop(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  return (ROUND_TOPS.find(top => top * power >= value) ?? 10) * power
}

function isNamed(index: number, { unit, columns }: UsageChart): boolean {
  if (unit === 'hour') return index % TICK_HOURS === 0
  const step = unit === 'day' && columns.length <= ALL_TICKS ? 1 : Math.ceil(columns.length / MOST_TICKS)
  return (columns.length - 1 - index) % step === 0
}

const sumOf = ({ values }: UsageColumn): number => Object.values(values).reduce((sum, value) => sum + value, 0)

interface Series { readonly key: string; readonly color: number | undefined; readonly name: string }

function seriesOf({ report: { chart, by }, names, t }: PartProps): readonly Series[] {
  const colored = chart.series.map(({ key, color }) => ({ key, color, name: names.row(by, key) }))
  if (chart.restCount === 0) return colored
  return [...colored, { key: REST, color: undefined, name: t('chart.rest', { count: chart.restCount }) }]
}

function ColumnHint({ column, series, show, writing, t }: Pick<PartProps, 'writing' | 't'> & {
  readonly column: UsageColumn
  readonly series: readonly Series[]
  readonly show: (value: number) => string
}) {
  const used = series.filter(({ key }) => (column.values[key] ?? 0) > 0).toReversed()
  return <>
    <b>{writing.column(column)}</b>
    {used.length === 0 && <div><span>{t('chart.none')}</span></div>}
    {used.map(({ key, color, name }) => <div key={key} style={seriesStyle(color)}>
      <i /><span>{name}</span><em>{show(column.values[key] ?? 0)}</em></div>)}
    {used.length > 1 && <div data-total=""><span>{t('chart.total')}</span><em>{show(sumOf(column))}</em></div>}
  </>
}

function Plot({ series, ...props }: PartProps & { readonly series: readonly Series[] }) {
  const { report: { chart, money }, query: { measure }, model, writing, t } = props
  const { pointed, point, leave } = usePointed()
  const show = useCallback((value: number): string => (
    measure === 'tokens' ? writing.short(value) : writing.money(value, money)
  ), [measure, writing, money])
  // An axis in yuan ends at a round number of yuan.
  const scale = measure === 'tokens' ? 1 : inCurrency(1, money)
  const top = roundTop(Math.max(...chart.columns.map(sumOf)) * scale)
  const axis = (value: number): string => measure === 'tokens' ? writing.round(value) : writing.axisMoney(value, money)
  const upward = series.toReversed()
  const column = pointed && chart.columns[pointed.index]
  return <>
    <div className={css.plot} role="group" aria-label={t('chart', { unit: t(`unit.${chart.unit}`) })}>
      {LINES.map(line => <div key={line} className={css.line} style={{ bottom: `${String(line * 100)}%` }}>
        <span>{line === 0 ? '0' : axis(top * line)}</span></div>)}
      <div className={css.columns} onPointerLeave={leave}>{chart.columns.map((each, index) => <button key={each.hour ?? each.from} type="button"
        aria-label={t('colon', { name: writing.column(each), value: show(sumOf(each)) })}
        onPointerEnter={(event) => { if (each.isFuture) leave(); else point(index, event.currentTarget) }}
        onFocus={(event) => { if (!each.isFuture && event.currentTarget.matches(':focus-visible')) point(index, event.currentTarget) }} onBlur={leave}
        onClick={() => { if (each.hour === undefined) model.pickDays(each.from, each.to) }}>
        {upward.filter(({ key }) => (each.values[key] ?? 0) > 0).map(({ key, color }) => <i key={key}
          style={{ ...seriesStyle(color), height: `max(1px, calc(${String((each.values[key] ?? 0) * scale / top * 100)}% - 2px))` }} />)}
      </button>)}</div>
    </div>
    <div className={css.ticks} aria-hidden="true">{chart.columns.map((each, index) => <span key={each.hour ?? each.from}>{isNamed(index, chart) && <b>{writing.tick(each)}</b>}</span>)}</div>
    {series.length > 1 && <div className={css.series}>
      {series.map(({ key, color, name }) => <span key={key} style={seriesStyle(color)}><i />{name}</span>)}
    </div>}
    {pointed !== undefined && column !== undefined && <Hint key={pointed.index} target={pointed.target} side="beside">
      <ColumnHint column={column} series={series} show={show} writing={writing} t={t} /></Hint>}
  </>
}

/**
 * Draw the chart, with the two switches that go for the table under it as well.
 * @param props - the numbers, what is looked at now, and how it is written.
 * @returns the card.
 */
export function Chart({ wanted, ...props }: PartProps & { readonly wanted: UsageQuery }) {
  const { report: { chart, by, sums }, model, t } = props
  const series = seriesOf(props)
  const isAllSubscribed = sums.metered === 0 && sums.unpriced === 0
  const reason = isAllSubscribed ? 'chart.subscribed' : 'chart.noCost'
  return <section className={css.chart}>
    <header>
      <h3>{t(`unit.${chart.unit}`)}</h3>
      <SettingsTabs isSmall label={t('measure')} shown={wanted.measure} onPick={model.goBy} tabs={MEASURES.map(id => ({ id, name: t(`measure.${id}`) }))} />
      <div><span>{t('by.start')}</span>
        <SettingsTabs isSmall label={t('by')} shown={wanted.by ?? by} onPick={model.splitBy} tabs={DIMENSIONS.map(id => ({ id, name: t(`dimension.${id}`) }))} />
        <span>{t('by.end')}</span></div>
    </header>
    {series.length === 0 ? <p>{t(reason)}</p> : <Plot {...props} series={series} />}
  </section>
}
