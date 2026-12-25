/** Numbers, money and days as the interface language writes them. @module */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Clock, Day, MoneyStyle, UsageColumn, UsageRange } from '../types.ts'

/** The copy of these pages. */
export type Words = TranslateNS<'oaUsage'>

const DAY_MS = 86_400_000
/** Up to here a number is written out. */
const WRITTEN_OUT = 10_000
/** From here on cents say nothing. */
const NO_CENTS = 10_000
/** Rounded to three digits, this much of a unit is written in the next one. */
const NEXT_UNIT = 0.9995
/** Between two characters of these no space stands. */
const HAN_GAP = /(?<=\p{Script=Han}) (?=\p{Script=Han})/gu

/** A number as it stands in a headline: the figure and the unit after it. */
export interface Shortened { readonly figure: string; readonly unit: string }

interface Unit { readonly name: string; readonly size: number }

function unitsOf(t: Words): readonly Unit[] {
  return t('number.units').split(' ').map((unit) => {
    const [name = '', zeros] = unit.split('=')
    return { name, size: 10 ** Number(zeros) }
  })
}

/** Writes numbers, money and days. */
export class Writing {
  private readonly units: readonly Unit[]
  private readonly dates = new Map<string, Intl.DateTimeFormat>()

  /**
   * @param t - the copy.
   * @param language - the interface language.
   */
  constructor(private readonly t: Words, private readonly language: string) {
    this.units = unitsOf(t)
  }

  /** @param value - a whole number. @returns it to the last digit. */
  whole(value: number): string {
    return Math.round(value).toLocaleString(this.language)
  }

  /** @param value - a number. @returns three digits of it, with the unit. */
  shortened(value: number): Shortened {
    if (value < WRITTEN_OUT) return { figure: this.whole(value), unit: '' }
    const fits = this.units.findIndex((_, index) => value < (this.units[index + 1]?.size ?? Infinity) * NEXT_UNIT)
    const unit = this.units[fits] ?? { name: '', size: 1 }
    const scaled = value / unit.size
    if (scaled >= 1000) return { figure: this.whole(scaled), unit: unit.name }
    const decimals = Math.max(0, 2 - Math.floor(Math.log10(scaled)))
    return { figure: this.fixed(scaled, Math.min(2, decimals)), unit: unit.name }
  }

  /** @param value - a number. @returns it shortened, in one piece. */
  short(value: number): string {
    return this.joined(this.shortened(value))
  }

  /** @param value - a round number. @returns it shortened, without zeros after the point. */
  round(value: number): string {
    const { figure, unit } = this.shortened(value)
    const point = this.fixed(0.5, 1).charAt(1)
    const [whole = '', rest] = figure.split(point)
    const kept = rest?.replace(/0+$/u, '') ?? ''
    return this.joined({ figure: kept === '' ? whole : `${whole}${point}${kept}`, unit })
  }

  /** @param value - tokens. @returns them, named. */
  tokens(value: number): string {
    return this.t('tokens', { count: this.short(value) })
  }

  /**
   * @param dollars - US dollars.
   * @param style - how amounts are written.
   * @returns the amount.
   */
  money(dollars: number, style: MoneyStyle): string {
    const amount = inCurrency(dollars, style)
    const least = this.fixed(0.01, 2)
    if (amount > 0 && amount < 0.01) return `${signOf(style)} <${least}`
    return `${signOf(style)} ${amount >= NO_CENTS ? this.whole(amount) : this.fixed(amount, 2)}`
  }

  /**
   * @param dollars - US dollars.
   * @param style - how amounts are written.
   * @returns the amount with more digits than are of use.
   */
  exactMoney(dollars: number, style: MoneyStyle): string {
    return `${signOf(style)} ${this.fixed(inCurrency(dollars, style), 4)}`
  }

  /**
   * @param amount - an amount on the axis of the chart.
   * @param style - how amounts are written.
   * @returns the amount, without cents it does not have.
   */
  axisMoney(amount: number, style: MoneyStyle): string {
    return `${signOf(style)} ${Number(amount.toPrecision(3)).toLocaleString(this.language)}`
  }

  /** @param part - a part. @param whole - what it is of. @returns its share. */
  share(part: number, whole: number): string {
    const percent = whole === 0 ? 0 : part / whole * 100
    return percent > 0 && percent < 1 ? '<1%' : `${String(Math.round(percent))}%`
  }

  /** @param value - a number. @param decimals - how many digits stand after the point. @returns it. */
  fixed(value: number, decimals: number): string {
    return value.toLocaleString(this.language, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  }

  /** @param day - a day. @returns its month and day. */
  day(day: Day): string {
    const date = dateOf(day)
    return this.t('day.name', { month: date.getUTCMonth() + 1, day: date.getUTCDate(), name: this.format({ month: 'long', day: 'numeric' }, date) })
  }

  /** @param day - a day. @returns it with the day of the week. */
  dayOfWeek(day: Day): string {
    return this.t('day.withWeekday', { name: this.day(day), weekday: this.format({ weekday: 'short' }, dateOf(day)) })
  }

  /** @param from - the first day. @param to - the last. @returns all of them. */
  days(from: Day, to: Day): string {
    if (from === to) return this.day(from)
    const [first, last] = [dateOf(from), dateOf(to)]
    const isOneMonth = first.getUTCMonth() === last.getUTCMonth() && first.getUTCFullYear() === last.getUTCFullYear()
    return this.t(isOneMonth ? 'day.spanInMonth' : 'day.span', { from: this.day(from), to: this.day(to), day: last.getUTCDate() })
  }

  /** @param range - what is counted. @param from - its first day. @param to - its last. @returns its name. */
  range(range: UsageRange, from: Day, to: Day): string {
    return typeof range === 'object' ? this.days(from, to) : this.t(`range.${range}`)
  }

  /** @param day - a day. @returns its month, short. */
  month(day: Day): string {
    const date = dateOf(day)
    return this.t('month.name', { month: date.getUTCMonth() + 1, name: this.format({ month: 'short' }, date) })
  }

  /** @param day - a day. @returns its month and year. */
  monthOfYear(day: Day): string {
    const date = dateOf(day)
    return this.t('month.withYear', { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, name: this.format({ year: 'numeric', month: 'long' }, date) })
  }

  /** @param day - a day. @returns one or two letters for its day of the week. */
  weekday(day: Day): string {
    return this.format({ weekday: 'narrow' }, dateOf(day))
  }

  /** @param clock - a moment. @returns its time. */
  time(clock: Clock): string {
    return this.format({ hour: '2-digit', minute: '2-digit' }, new Date(clock))
  }

  /** @param clock - a moment. @param today - today. @returns when that was. */
  moment(clock: Clock, today: Day): string {
    const day = Math.floor(clock / DAY_MS)
    const time = this.time(clock)
    if (day === today) return this.t('moment.today', { time })
    if (day === today - 1) return this.t('moment.yesterday', { time })
    return this.t('moment.day', { day: this.day(day), time })
  }

  /** @param column - a column of the chart. @returns what it stands for. */
  column({ from, to, hour }: UsageColumn): string {
    if (hour !== undefined) return this.t('hour.span', { day: this.day(from), from: hour, to: hour + 1 })
    return from === to ? this.dayOfWeek(from) : this.days(from, to)
  }

  /** @param column - a column of the chart. @returns what stands under it. */
  tick({ from, hour }: UsageColumn): string {
    return hour === undefined ? this.format({ month: 'numeric', day: 'numeric' }, dateOf(from)) : this.t('hour.name', { hour })
  }

  /** @param names - names. @returns them in one line. */
  list(names: readonly string[]): string {
    return names.join(this.t('separator'))
  }

  /** @param text - copy with names filled in, which may be in letters or in characters. @returns it without spaces between characters. */
  spaced(text: string): string {
    return text.replace(HAN_GAP, '')
  }

  private joined({ figure, unit }: Shortened): string {
    return unit === '' ? figure : this.t('number.withUnit', { number: figure, unit })
  }

  private format(options: Intl.DateTimeFormatOptions, date: Date): string {
    const key = JSON.stringify(options)
    const known = this.dates.get(key) ?? new Intl.DateTimeFormat(this.language, { ...options, timeZone: 'UTC' })
    this.dates.set(key, known)
    return known.format(date)
  }
}

/** @param day - a day. @returns the start of it by a clock in UTC. */
export function dateOf(day: Day): Date {
  return new Date(day * DAY_MS)
}

/** @param dollars - US dollars. @param style - how amounts are written. @returns as much in that currency. */
export function inCurrency(dollars: number, { currency, rate }: MoneyStyle): number {
  return currency === 'CNY' ? dollars * rate : dollars
}

/** @param style - how amounts are written. @returns the sign before them. */
export function signOf({ currency }: MoneyStyle): string {
  return currency === 'CNY' ? '¥' : '$'
}
