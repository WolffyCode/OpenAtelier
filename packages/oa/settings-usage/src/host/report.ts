/**
 * Counts what the page shows out of the ledger's sums, in one pass over them: the totals, the chart and the tables all
 * come from the same slots, so they always add up.
 */
import {
  type Day, type Dimension, providerKey, type UsageChart, type UsageColumn, type UsageFilter, type UsageOption, type UsageQuery,
  type UsageReport, type UsageRow, type UsageSums, type UsageTable,
} from '../types.ts'
import { daysIn, type Quarters, weekdayOf } from './calendar.ts'
import { colored } from './colors.ts'
import { type House, type Slot, totalOf } from './ledger.ts'

/** The weeks of the picture of the days. */
const shownWeeks = 54
/** Up to this many days a column of the chart is one of them, beyond that a week. */
const mostDays = 35

/** What the counting needs besides the slots. */
export interface Books {
  readonly slots: Iterable<Slot>
  readonly houses: ReadonlyMap<number, House>
  readonly quarters: Quarters
  /** The hour it is, in hours since the day 1970-01-01. */
  readonly now: number
  readonly folderOf: (conversation: string) => string
  readonly isSubscribed: (house: string) => boolean
  /** Subscriptions count by what they would cost. */
  readonly showsEstimate: boolean
  /** The kept order of what has colors. */
  readonly orders: Readonly<Record<Dimension, readonly string[]>>
}

/** What is counted; the names of things, the money and what is missing come from elsewhere. */
export type Counted = Pick<UsageReport,
  'today' | 'since' | 'from' | 'to' | 'sums' | 'unpriced' | 'houses' | 'before' | 'lastDay' | 'days' | 'by' | 'chart' | 'groups' | 'conversations'
  | 'projects' | 'options' | 'tree'>

type OpenSums = { -readonly [Key in keyof UsageSums]: UsageSums[Key] }

function noSums(): OpenSums {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0, cost: 0, metered: 0, subscribed: 0, estimate: 0, unpriced: 0 }
}

function count(sums: OpenSums, slot: Slot, isSubscribed: boolean): void {
  sums.input += slot.input
  sums.cacheRead += slot.cacheRead
  sums.cacheWrite += slot.cacheWrite
  sums.output += slot.output
  sums.calls += slot.calls
  if (isSubscribed) {
    sums.subscribed += totalOf(slot)
    sums.estimate += slot.cost
    return
  }
  sums.cost += slot.cost
  sums.metered += totalOf(slot) - slot.unpriced
  sums.unpriced += slot.unpriced
}

function add(totals: Map<string, number>, key: string, value: number): void {
  totals.set(key, (totals.get(key) ?? 0) + value)
}

function byMost(totals: ReadonlyMap<string, number>): string[] {
  return [...totals].toSorted(([, left], [, right]) => right - left).map(([key]) => key)
}

/** One line of a table while it is counted. */
class Line {
  readonly sums = noSums()
  private readonly clis = new Map<string, number>()
  private readonly houses = new Map<string, number>()
  private readonly models = new Map<string, number>()
  private readonly unpriced = new Set<string>()

  constructor(readonly key: string) {}

  take(slot: Slot, house: House, isSubscribed: boolean): void {
    const tokens = totalOf(slot)
    count(this.sums, slot, isSubscribed)
    add(this.clis, house.cli, tokens)
    add(this.houses, house.house, tokens)
    add(this.models, slot.modelId, tokens)
    if (!isSubscribed && slot.unpriced > 0) this.unpriced.add(house.house)
  }

  row(): UsageRow {
    const { key, sums, clis, houses, models, unpriced } = this
    return { key, sums, clis: byMost(clis), houses: byMost(houses), models: byMost(models), unpriced: [...unpriced] }
  }
}

function lineOf(lines: Map<string, Line>, key: string): Line {
  const line = lines.get(key) ?? new Line(key)
  lines.set(key, line)
  return line
}

/** The filter, each list as a set; an absent one lets everything through. */
class Sieve {
  private readonly clis: ReadonlySet<string> | undefined
  private readonly providers: ReadonlySet<string> | undefined
  private readonly models: ReadonlySet<string> | undefined
  private readonly conversations: ReadonlySet<string> | undefined
  private readonly projects: ReadonlySet<string> | undefined

  constructor(filter: UsageFilter) {
    const setOf = (list: readonly string[]) => (list.length === 0 ? undefined : new Set(list))
    this.clis = setOf(filter.clis)
    this.providers = setOf(filter.providers)
    this.models = setOf(filter.models)
    this.conversations = setOf(filter.conversations)
    this.projects = setOf(filter.projects)
  }

  /** @returns How many of the four steps it passes: conversation and project, then the CLI, the provider and the model. */
  steps(conversation: string, folder: string, cli: string, provider: string, model: string): number {
    if (this.conversations?.has(conversation) === false || this.projects?.has(folder) === false) return 0
    if (this.clis?.has(cli) === false) return 1
    if (this.providers?.has(provider) === false) return 2
    return this.models?.has(model) === false ? 3 : 4
  }
}

/** How the chart is cut into columns. */
class Columns {
  readonly unit: UsageChart['unit']
  private readonly values: Map<string, number>[]
  private readonly firstWeek: Day

  constructor(private readonly from: Day, private readonly to: Day, private readonly now: number) {
    const days = to - from + 1
    this.firstWeek = from - weekdayOf(from)
    if (days === 1) this.unit = 'hour'
    else this.unit = days <= mostDays ? 'day' : 'week'
    const counts = { hour: 24, day: days, week: Math.ceil((to - this.firstWeek + 1) / 7) }
    this.values = Array.from({ length: counts[this.unit] }, () => new Map<string, number>())
  }

  take(hour: number, key: string, value: number): void {
    const day = Math.floor(hour / 24)
    const places = { hour: hour - this.from * 24, day: day - this.from, week: Math.floor((day - this.firstWeek) / 7) }
    const column = this.values[places[this.unit]]
    if (column) add(column, key, value)
  }

  columns(series: ReadonlySet<string>): UsageColumn[] {
    return this.values.map((column, index) => {
      const values: Record<string, number> = {}
      for (const [key, value] of column) {
        const drawnAs = series.has(key) ? key : ''
        if (value > 0) values[drawnAs] = (values[drawnAs] ?? 0) + value
      }
      return { ...this.placeOf(index), values }
    })
  }

  private placeOf(index: number): Omit<UsageColumn, 'values'> {
    if (this.unit === 'hour') return { from: this.from, to: this.to, hour: index, isFuture: this.from * 24 + index > this.now }
    if (this.unit === 'day') return { from: this.from + index, to: this.from + index, isFuture: false }
    const monday = this.firstWeek + index * 7
    return { from: Math.max(monday, this.from), to: Math.min(monday + 6, this.to), isFuture: false }
  }
}

/** What to split by when the user did not say: what several were picked of, or else one step below the one picked. */
function dimensionFor({ clis, providers, models, conversations }: UsageFilter, houses: number, usedClis: number): Dimension {
  if (models.length > 1) return 'model'
  if (models.length === 1 && houses > 1) return 'house'
  if (models.length === 1) return usedClis > 1 ? 'cli' : 'model'
  if (providers.length > 0) return houses > 1 ? 'house' : 'model'
  if (clis.length === 1) return 'house'
  return conversations.length > 0 ? 'model' : 'cli'
}

function keysOf(slot: Slot, { cli, house }: House): Readonly<Record<Dimension, string>> {
  return { cli, house, model: slot.modelId }
}

function firstQuarter(slots: Iterable<Slot>): number | undefined {
  let first: number | undefined
  for (const { quarter, calls } of slots) if (calls > 0 && (first === undefined || quarter < first)) first = quarter
  return first
}

/** @param sums Something counted.
 * @param query What the page goes by.
 * @param showsEstimate Whether subscriptions count by what they would cost.
 * @returns What it is ordered and drawn by.
 */
function valueOf(sums: UsageSums, { measure }: UsageQuery, showsEstimate: boolean): number {
  return measure === 'tokens' ? totalOf(sums) : sums.cost + (showsEstimate ? sums.estimate : 0)
}

/** Counts what a page shows.
 * @param books The ledger's sums and what they are read with.
 * @param query What the page asks for.
 * @returns The numbers.
 */
export function countUsage(books: Books, query: UsageQuery): Counted {
  const { slots, houses, quarters, now, folderOf, isSubscribed, showsEstimate, orders } = books
  const { filter, range, measure, limit } = query
  const today = Math.floor(now / 24)
  const first = firstQuarter(slots)
  const since = first === undefined ? null : Math.floor(quarters.hourOf(first) / 24)
  const { from, to } = daysIn(range, today, since ?? today)
  const length = to - from + 1
  const isCompared = range !== 'all' && range !== 'today' && since !== null && from - length >= since
  const weeksFrom = today - weekdayOf(today) - (shownWeeks - 1) * 7
  const sieve = new Sieve(filter)
  const folders = new Map<string, string>()
  const subscribed = new Map([...houses.values()].map(({ house }) => [house, isSubscribed(house)]))

  const sums = noSums()
  let before = 0
  let lastDay: Day | null = null
  const dayTokens = new Array<number>(today - weeksFrom + 1).fill(0)
  const dayCalls = new Array<number>(today - weeksFrom + 1).fill(0)
  const options = { clis: new Map<string, number>(), providers: new Map<string, number>(), models: new Map<string, number>() }
  const tree = new Map<string, Set<string>>()
  const lines = { cli: new Map<string, Line>(), house: new Map<string, Line>(), model: new Map<string, Line>() }
  const conversations = new Map<string, Line>()
  const projects = new Map<string, Line>()
  const columns = new Columns(from, to, now)
  const counted: { slot: Slot; house: House; hour: number }[] = []

  for (const slot of slots) {
    const house = houses.get(slot.house)
    if (house === undefined || slot.calls === 0) continue
    const known = folders.get(slot.session)
    const folder = known ?? folderOf(slot.session)
    if (known === undefined) folders.set(slot.session, folder)
    const provider = providerKey(house.cli, house.house)
    const models = tree.get(provider) ?? new Set<string>()
    tree.set(provider, models.add(slot.modelId))
    const steps = sieve.steps(slot.session, folder, house.cli, provider, slot.modelId)
    if (steps === 0) continue
    const hour = quarters.hourOf(slot.quarter)
    const day = Math.floor(hour / 24)
    const tokens = totalOf(slot)
    const isInRange = day >= from && day <= to
    const inRange = isInRange ? tokens : 0
    // Of each kind what fits all but itself and what is under it, so picking changes neither the numbers nor the order.
    add(options.clis, house.cli, inRange)
    if (steps > 1) add(options.providers, provider, inRange)
    if (steps > 2) add(options.models, slot.modelId, inRange)
    if (steps < 4) continue
    lastDay = Math.max(lastDay ?? day, day)
    if (day >= weeksFrom && day <= today) {
      dayTokens[day - weeksFrom] = (dayTokens[day - weeksFrom] ?? 0) + tokens
      dayCalls[day - weeksFrom] = (dayCalls[day - weeksFrom] ?? 0) + slot.calls
    }
    if (day < from && day >= from - length) before += tokens
    if (!isInRange) continue
    const isOnSubscription = subscribed.get(house.house) === true
    count(sums, slot, isOnSubscription)
    lineOf(lines.cli, house.cli).take(slot, house, isOnSubscription)
    lineOf(lines.house, house.house).take(slot, house, isOnSubscription)
    lineOf(lines.model, slot.modelId).take(slot, house, isOnSubscription)
    lineOf(projects, folder).take(slot, house, isOnSubscription)
    // Those that were deleted have no folder any more and stand together.
    lineOf(conversations, folder === '' ? '' : slot.session).take(slot, house, isOnSubscription)
    counted.push({ slot, house, hour })
  }

  const by = query.by ?? dimensionFor(filter, lines.house.size, lines.cli.size)
  const worth = (line: { readonly sums: UsageSums }) => valueOf(line.sums, query, showsEstimate)
  const tableOf = (all: ReadonlyMap<string, Line>, most: number): UsageTable => {
    const sorted = [...all.values()].toSorted((left, right) => worth(right) - worth(left) || totalOf(right.sums) - totalOf(left.sums))
    return { rows: sorted.slice(0, most).map(line => line.row()), count: all.size }
  }
  const groups = tableOf(lines[by], Infinity)
  const { series, restCount } = colored(orders[by], groups.rows.filter(row => worth(row) > 0).map(({ key }) => key))
  for (const { slot, house, hour } of counted) {
    const isOnSubscription = subscribed.get(house.house) === true
    const costs = isOnSubscription && !showsEstimate ? 0 : slot.cost
    columns.take(hour, keysOf(slot, house)[by], measure === 'tokens' ? totalOf(slot) : costs)
  }
  const optionsOf = (totals: ReadonlyMap<string, number>): UsageOption[] => (
    [...totals].map(([key, tokens]) => ({ key, tokens })).toSorted((left, right) => right.tokens - left.tokens)
  )
  const byHouse = byMost(new Map([...lines.house].map(([key, line]) => [key, totalOf(line.sums)])))
  return {
    today, since, from, to, sums, before: isCompared ? before : null, lastDay, by, groups,
    unpriced: byHouse.filter(house => (lines.house.get(house)?.sums.unpriced ?? 0) > 0),
    houses: {
      metered: byHouse.filter(house => subscribed.get(house) !== true), subscribed: byHouse.filter(house => subscribed.get(house) === true),
    },
    days: { from: weeksFrom, tokens: dayTokens, calls: dayCalls },
    chart: { unit: columns.unit, columns: columns.columns(new Set(series.map(({ key }) => key))), series, restCount },
    conversations: tableOf(conversations, limit), projects: tableOf(projects, limit),
    options: { clis: optionsOf(options.clis), providers: optionsOf(options.providers), models: optionsOf(options.models) },
    tree: Object.fromEntries([...tree].map(([provider, models]) => [provider, [...models]])),
  }
}
