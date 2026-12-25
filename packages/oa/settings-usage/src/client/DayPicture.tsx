/**
 * The last year, a square for each day: the more was used, the brighter. It goes by the filter, not by the time counted.
 * @module
 */
import { Fragment, memo, useCallback, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import type { Day, UsageReport } from '../types.ts'
import { isFiltered } from './filter.ts'
import { Hint, usePointed } from './Hint.tsx'
import type { PartProps } from './part-props.ts'
import { streaksOf } from './streaks.ts'
import type { UsageModel } from './usage-model.ts'
import { dateOf, type Words, type Writing } from './words.ts'
import css from './Usage.module.css'

const WEEKS = 54
const WEEK_DAYS = 7
/** A square and the space after it. */
const PITCH = 14
/** Of the first month so much has to be there for its name to fit. */
const LAST_NAMED_DAY = 14
const LEVELS = [1, 2, 3, 4] as const
/** The weekdays that are named: the first, third, fifth and last. */
const NAMED_WEEKDAYS = [0, 2, 4, 6]
/** Any Monday. */
const SOME_MONDAY = 4
const STEPS: Readonly<Partial<Record<string, number>>> = { ArrowLeft: -WEEK_DAYS, ArrowRight: WEEK_DAYS, ArrowUp: -1, ArrowDown: 1 }

type Level = 0 | typeof LEVELS[number]

function levelOf(tokens: number, levels: UsageReport['levels']): Level {
  if (tokens <= 0) return 0
  return 1 + levels.filter(level => tokens >= level).length as Level
}

type Corner = readonly [week: number, day: number]

/** The outlines around some days: the first and the last week may be only a part of one, and then two that do not touch. */
function outlines(from: number, to: number): readonly (readonly Corner[])[] {
  const [firstWeek, firstDay] = [Math.floor(from / WEEK_DAYS), from % WEEK_DAYS]
  const [lastWeek, lastDay] = [Math.floor(to / WEEK_DAYS), to % WEEK_DAYS]
  const box = (week: number, top: number, bottom: number): readonly Corner[] => (
    [[week, top], [week + 1, top], [week + 1, bottom + 1], [week, bottom + 1]]
  )
  if (firstWeek === lastWeek) return [box(firstWeek, firstDay, lastDay)]
  const areApart = lastWeek === firstWeek + 1 && lastDay < firstDay
  if (areApart) return [box(firstWeek, firstDay, WEEK_DAYS - 1), box(lastWeek, 0, lastDay)]
  return [[
    [firstWeek, firstDay], [firstWeek + 1, firstDay], [firstWeek + 1, 0], [lastWeek + 1, 0], [lastWeek + 1, lastDay + 1],
    [lastWeek, lastDay + 1], [lastWeek, WEEK_DAYS], [firstWeek, WEEK_DAYS],
  ]]
}

const pointsOf = (corners: readonly Corner[]): string => corners.flat().map(step => step * PITCH + 0.5).join(' ')

/** @returns the weeks a month begins in, with a day of it. */
function monthsOf(from: Day): { readonly week: number; readonly day: Day }[] {
  return Array.from({ length: WEEKS }, (_, week) => ({ week, day: from + week * WEEK_DAYS })).filter(({ week, day }) => week === 0
    ? dateOf(day).getUTCDate() <= LAST_NAMED_DAY : dateOf(day).getUTCMonth() !== dateOf(day - WEEK_DAYS).getUTCMonth())
}

interface SquaresProps {
  readonly days: UsageReport['days']
  readonly levels: UsageReport['levels']
  readonly point: (index: number, target: Element) => void
  readonly leave: () => void
  readonly model: UsageModel
  readonly writing: Writing
  readonly t: Words
}

const indexAt = ({ target }: SyntheticEvent): number | undefined => {
  const index = target instanceof HTMLElement ? target.dataset.day : undefined
  return index === undefined ? undefined : Number(index)
}

/** The squares. Pointing at one draws none of them again. */
const Squares = memo(function Squares({ days, levels, point, leave, model, writing, t }: SquaresProps) {
  const grid = useRef<HTMLDivElement>(null)
  const last = days.tokens.length - 1
  const [reached, setReached] = useState(last)
  const show = useCallback((event: SyntheticEvent): void => {
    const index = indexAt(event)
    if (index !== undefined) point(index, event.target as Element)
  }, [point])
  const walk = (event: KeyboardEvent): void => {
    const step = STEPS[event.key]
    const index = indexAt(event)
    if (step === undefined || index === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const next = index + step
    if (next < 0 || next > last) return
    setReached(next)
    grid.current?.querySelector<HTMLElement>(`[data-day="${String(next)}"]`)?.focus()
  }
  const pick = (event: SyntheticEvent): void => {
    const index = indexAt(event)
    if (index !== undefined) model.pickDays(days.from + index, days.from + index)
  }
  return <div ref={grid} className={css.squares} role="grid" aria-label={t('days.grid')} onPointerOver={show} onPointerLeave={leave} onFocus={show} onBlur={leave}
    onKeyDown={walk} onClick={pick}>
    {days.tokens.map((tokens, index) => {
      const level = levelOf(tokens, levels)
      const used = level === 0 ? t('day.unused') : t('day.used', { level: t(`level.${level}`), tokens: writing.tokens(tokens) })
      return <button key={index} type="button" role="gridcell" data-day={index} data-level={level === 0 ? undefined : level} tabIndex={index === Math.min(reached, last) ? 0 : -1}
        aria-label={`${writing.day(days.from + index)}${t('separator')}${used}`} />
    })}
  </div>
})

function Legend({ levels, writing, t }: Pick<PartProps, 'writing' | 't'> & { readonly levels: UsageReport['levels'] }) {
  return <div className={css.legend}>
    <span><i />{t('level.none')}</span>
    {LEVELS.map(level => <span key={level}><i data-level={level} /><b>{t(`level.${level}`)}</b>
      {level === 1 ? t('level.below', { count: writing.round(levels[0]) }) : t('level.from', { count: writing.round(levels[level - 2] ?? 0) })}</span>)}
  </div>
}

function DaysSummary({ report, query, t }: PartProps) {
  const { used, longest, running } = streaksOf(report.days)
  if (used === 0) return <p>{t(isFiltered(query.filter) ? 'days.none.picked' : 'days.none')}</p>
  return <p><Emphasized text={t('days.used', { count: used })} />
    {longest > 1 && longest !== running && <span><Emphasized text={t('days.longest', { count: longest })} /></span>}
    {running > 1 && <Emphasized text={t('days.running', { count: running })} />}</p>
}

/** Copy with `*…*` around what stands out. */
function Emphasized({ text }: { readonly text: string }) {
  return <>{text.split('*').map((part, index) => index % 2 === 1 ? <b key={index}>{part}</b> : <Fragment key={index}>{part}</Fragment>)}</>
}

/**
 * Draw the picture of the days.
 * @param props - the numbers and how they are written.
 * @returns the card.
 */
export function DayPicture(props: PartProps) {
  const { report: { days, levels, since, from, to }, query, model, writing, t } = props
  const { pointed, point, leave } = usePointed()
  const months = useMemo(() => monthsOf(days.from), [days.from])
  const first = Math.max(0, from - days.from)
  const isOutlined = query.range !== 'all' && since !== null && to >= days.from
  const tokens = pointed && days.tokens[pointed.index]
  const level = levelOf(tokens ?? 0, levels)
  return <section className={css.days}>
    <header><h3>{t('days')}</h3><DaysSummary {...props} /></header>
    <div className={css.year}>
      <div className={css.weekdays} aria-hidden="true">{Array.from({ length: WEEK_DAYS }, (_, day) => <span key={day}>{NAMED_WEEKDAYS.includes(day) && writing.weekday(SOME_MONDAY + day)}</span>)}</div>
      <div className={css.window}><div className={css.weeks} style={{ width: WEEKS * PITCH - 3 }}>
        <div className={css.months} aria-hidden="true">{months.map(({ week, day }) => <span key={week} style={{ left: week * PITCH }}>{writing.month(day)}</span>)}</div>
        <Squares days={days} levels={levels} point={point} leave={leave} model={model} writing={writing} t={t} />
        {isOutlined && <svg width={WEEKS * PITCH} height={WEEK_DAYS * PITCH} aria-hidden="true">
          {outlines(first, to - days.from).map(pointsOf).map(points => <polygon key={points} points={points} />)}
        </svg>}
      </div></div>
    </div>
    <Legend levels={levels} writing={writing} t={t} />
    {pointed !== undefined && tokens !== undefined && <Hint key={pointed.index} target={pointed.target} side="over"><b>{writing.dayOfWeek(days.from + pointed.index)}</b>
      {level === 0 ? <div><span>{t('day.unused')}</span></div> : <>
        <div><i data-level={level} /><span>{t(`level.${level}`)}</span><em>{writing.tokens(tokens)}</em></div>
        <div><span>{t('calls', { count: writing.whole(days.calls[pointed.index] ?? 0) })}</span></div></>}</Hint>}
  </section>
}
