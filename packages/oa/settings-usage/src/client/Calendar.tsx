/** Picking some days: one press for the first, one for the last. @module */
import { useCallback, useState } from 'react'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { Day } from '../types.ts'
import { dateOf, type Words, type Writing } from './words.ts'
import css from './Usage.module.css'

const DAY_MS = 86_400_000
/** 1970-01-01 was a Thursday. */
const MONDAY_SHIFT = 3
/** Any Monday. */
const SOME_MONDAY = 4
const WEEK = [0, 1, 2, 3, 4, 5, 6]

function monthFrom(day: Day, months: number): Day {
  const date = dateOf(day)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1) / DAY_MS
}

/** Some days. */
export interface Span { readonly from: Day; readonly to: Day }

/** A calendar. */
export interface CalendarProps {
  readonly today: Day
  /** The first day that can be picked. */
  readonly since: Day
  readonly picked: Span | undefined
  readonly onPick: (from: Day, to: Day) => void
  readonly writing: Writing
  readonly t: Words
}

function markOf(day: Day, { from, to }: Span): string | undefined {
  if (day === from || day === to) return 'end'
  return day > from && day < to ? 'within' : undefined
}

/**
 * Draw a month to pick days in.
 * @param props - which days there are, the ones picked and what picking does.
 * @returns the calendar.
 */
export function Calendar({ today, since, picked, onPick, writing, t }: CalendarProps) {
  const [month, setMonth] = useState(() => monthFrom(picked?.to ?? today, 0))
  const [first, setFirst] = useState<Day>()
  const days = monthFrom(month, 1) - month
  const lead = (month + MONDAY_SHIFT) % WEEK.length
  const span = first === undefined ? picked : { from: first, to: first }
  const pick = useCallback((day: Day): void => {
    if (first === undefined) setFirst(day)
    else onPick(Math.min(first, day), Math.max(first, day))
  }, [first, onPick])
  return <div className={css.calendar} role="group" aria-label={writing.monthOfYear(month)}>
    <header>
      <button type="button" aria-label={t('calendar.before')} disabled={month <= since} onClick={() => { setMonth(monthFrom(month, -1)) }}><Icon name="lucide/chevron-left" size={14} /></button>
      <b>{writing.monthOfYear(month)}</b>
      <button type="button" aria-label={t('calendar.after')} disabled={month + days > today} onClick={() => { setMonth(monthFrom(month, 1)) }}><Icon name="lucide/chevron-right" size={14} /></button>
    </header>
    <div>
      {WEEK.map(day => <small key={day}>{writing.weekday(SOME_MONDAY + day)}</small>)}
      {Array.from({ length: days }, (_, index) => month + index).map((day, index) => <button key={day} type="button" disabled={day < since || day > today}
        style={index === 0 ? { gridColumnStart: lead + 1 } : undefined} data-mark={span && markOf(day, span)} aria-label={writing.day(day)}
        onClick={() => { pick(day) }}>{index + 1}</button>)}
    </div>
    <p>{first === undefined ? t('calendar.start') : t('calendar.end', { day: writing.day(first) })}</p>
  </div>
}
