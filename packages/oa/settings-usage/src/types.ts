/**
 * What the Usage pages and their Host half say to each other.
 * @module @openatelier/settings-usage/types
 */
import type { CallGap, CallTokens } from '@openatelier/agent-contracts/host'
import type { ProviderWay } from '@openatelier/settings-models/types'

/** A calendar day of the Host, as the number of days since 1970-01-01. */
export type Day = number

/** What the clock of the Host shows, as the Unix epoch milliseconds at which a clock in UTC shows the same. */
export type Clock = number

/** What the chart and the table under it are split by. A house is a company or account, whichever CLIs use it. */
export type Dimension = 'cli' | 'house' | 'model'

/** What the chart, the order of the tables and the shares go by. */
export type Measure = 'tokens' | 'cost'

/** The time that is counted: today, the last 7 or 30 days, everything, or some days. */
export type UsageRange = 'today' | 'week' | 'month' | 'all' | { readonly from: Day; readonly to: Day }

/** What is counted. Of one kind any will do, and every kind has to fit; an empty list lets everything through. */
export interface UsageFilter {
  readonly clis: readonly string[]
  /** Houses under one CLI each, as {@link providerKey} writes them. */
  readonly providers: readonly string[]
  readonly models: readonly string[]
  readonly conversations: readonly string[]
  /** Folders; empty for the conversations that were deleted. */
  readonly projects: readonly string[]
}

/** What the page asks for. */
export interface UsageQuery {
  readonly range: UsageRange
  readonly filter: UsageFilter
  /** Null to have it follow from the filter. */
  readonly by: Dimension | null
  readonly measure: Measure
  /** How many conversations and projects to list at most. */
  readonly limit: number
}

/** Calls added up. */
export interface UsageSums extends CallTokens {
  readonly calls: number
  /** US dollars, of what is paid by use and has a price. */
  readonly cost: number
  /** Tokens of that. */
  readonly metered: number
  /** Tokens on a subscription. */
  readonly subscribed: number
  /** US dollars these would cost by the listed prices. */
  readonly estimate: number
  /** Tokens paid by use whose price is not known. */
  readonly unpriced: number
}

/** One line of a table. */
export interface UsageRow {
  readonly key: string
  readonly sums: UsageSums
  /** What it was made with, the most used first. */
  readonly clis: readonly string[]
  readonly houses: readonly string[]
  readonly models: readonly string[]
  /** The houses that lack a price. */
  readonly unpriced: readonly string[]
}

/** The lines of a table, and how many there are in all. */
export interface UsageTable { readonly rows: readonly UsageRow[]; readonly count: number }

/** One column of the chart. */
export interface UsageColumn {
  readonly from: Day
  readonly to: Day
  /** Set when a column is an hour. */
  readonly hour?: number
  readonly isFuture: boolean
  /** By the key of a series; the rest under the empty key. */
  readonly values: Readonly<Record<string, number>>
}

/** What stands in the columns of the chart. */
export interface UsageChart {
  readonly unit: 'hour' | 'day' | 'week'
  readonly columns: readonly UsageColumn[]
  /** The ones with a color of their own, by its place among the seven. */
  readonly series: readonly { readonly key: string; readonly color: number }[]
  /** How many are drawn together as the rest. */
  readonly restCount: number
}

/** Something to filter by. */
export interface UsageOption {
  readonly key: string
  /** In the time that is counted; 0 for one that was only used at another time. */
  readonly tokens: number
}

/** How a CLI is shown. */
export interface UsageCli { readonly name: string; readonly icon?: string }

/** How a house is shown. */
export interface UsageHouse {
  readonly name: string
  readonly way: ProviderWay
  /** It comes with the CLI. */
  readonly isFixed: boolean
  /** The CLI whose picture goes for its account. */
  readonly icon?: string
  /** Host name of its address, or its command. */
  readonly place: string
  readonly isSubscribed: boolean
}

/** A conversation as far as it is still there. */
export interface UsageConversation { readonly title: string; readonly cwd: string; readonly path: string }

/** The first reading of the earlier conversations. */
export interface UsageFilling { readonly done: number; readonly total: number; readonly reached: Day | null }

/** A CLI of which calls are missing. */
export interface UsageGap { readonly cli: string; readonly kind: CallGap; readonly since: Clock }

/** How amounts of money are written. */
export interface MoneyStyle {
  /** What they are written in. */
  readonly currency: 'CNY' | 'USD'
  /** Yuan for a US dollar. */
  readonly rate: number
  /** Say what subscriptions would cost, beside what is paid. */
  readonly showsEstimate: boolean
}

/** Everything the page shows. */
export interface UsageReport {
  readonly today: Day
  /** The first day with a call, null while there is none. */
  readonly since: Day | null
  /** When this was counted. */
  readonly countedAt: Clock
  readonly from: Day
  readonly to: Day
  readonly sums: UsageSums
  readonly unpriced: readonly string[]
  readonly houses: { readonly metered: readonly string[]; readonly subscribed: readonly string[] }
  /** Tokens in as many days before; null when that is not compared. */
  readonly before: number | null
  /** The last day that fits the filter at any time. */
  readonly lastDay: Day | null
  /** Each day of the last 54 weeks, the first a Monday, whatever the range is. */
  readonly days: { readonly from: Day; readonly tokens: readonly number[]; readonly calls: readonly number[] }
  /** From how many tokens on a day is of the second, third and fourth level. */
  readonly levels: readonly [number, number, number]
  readonly by: Dimension
  readonly chart: UsageChart
  readonly groups: UsageTable
  readonly conversations: UsageTable
  readonly projects: UsageTable
  readonly options: {
    readonly clis: readonly UsageOption[]
    readonly providers: readonly UsageOption[]
    readonly models: readonly UsageOption[]
  }
  /** The models of every provider key at any time. */
  readonly tree: Readonly<Record<string, readonly string[]>>
  readonly names: {
    readonly clis: Readonly<Record<string, UsageCli>>
    readonly houses: Readonly<Record<string, UsageHouse>>
    readonly models: Readonly<Record<string, string>>
    /** Of the conversations and projects that are listed or filtered by. */
    readonly conversations: Readonly<Record<string, UsageConversation>>
    readonly projects: Readonly<Record<string, string>>
  }
  readonly money: MoneyStyle
  readonly filling: UsageFilling | null
  readonly gaps: readonly UsageGap[]
}

/** The price of one model at one house, in US dollars for a million tokens. */
export interface ModelPrice {
  readonly model: string
  readonly name: string
  /** What the user pays; a kind that is not filled in is null. Absent when the user said nothing. */
  readonly own?: OwnRate
  /** What the maker lists. */
  readonly listed?: CallTokens
}

/** A price as it is being filled in. */
export interface OwnRate {
  /** For input that was not in the cache. */
  readonly input: number | null
  /** For input read from the cache. */
  readonly cacheRead: number | null
  /** For input written to the cache. */
  readonly cacheWrite: number | null
  /** For output, thinking included. */
  readonly output: number | null
}

/** A house and what its models cost. */
export interface HousePrices extends UsageHouse {
  readonly house: string
  /** The CLIs that use it. */
  readonly clis: readonly string[]
  /** Its listed prices are halved outside the maker's busy hours. */
  readonly hasCheapHours: boolean
  readonly models: readonly ModelPrice[]
}

/** Everything the page of prices shows. */
export interface PriceSettings {
  readonly money: MoneyStyle
  readonly houses: readonly HousePrices[]
  readonly clis: Readonly<Record<string, UsageCli>>
}

/**
 * Add up tokens.
 * @param tokens - some of each kind.
 * @returns all of them.
 */
export function totalOf(tokens: CallTokens): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output
}

/**
 * What the chart, the order of the tables and the shares go by.
 * @param sums - something counted.
 * @param measure - tokens or money.
 * @param showsEstimate - whether subscriptions count by what they would cost.
 * @returns the number.
 */
export function valueOf(sums: UsageSums, measure: Measure, showsEstimate: boolean): number {
  if (measure === 'tokens') return totalOf(sums)
  return showsEstimate ? sums.cost + sums.estimate : sums.cost
}

/**
 * Name a house under one CLI.
 * @param cli - the CLI.
 * @param house - the house.
 * @returns the key filters have for it.
 */
export function providerKey(cli: string, house: string): string {
  return `${cli}/${house}`
}

/**
 * Take a provider key apart.
 * @param key - the key.
 * @returns the CLI and the house.
 */
export function providerOf(key: string): { readonly cli: string; readonly house: string } {
  const end = key.indexOf('/')
  return { cli: key.slice(0, end), house: key.slice(end + 1) }
}
