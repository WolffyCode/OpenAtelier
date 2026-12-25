/**
 * What the Usage pages show and do in one window: what the user looks at, the numbers the Host counts for that, and the
 * prices.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type { Day, Dimension, HousePrices, Measure, ModelPrice, MoneyStyle, OwnRate, PriceSettings, UsageFilter, UsageQuery, UsageReport } from '../types.ts'
import { type FilterKind, NO_FILTER, withPicked } from './filter.ts'

type Asked = Promise<RemoteResult<void>>

/** The page of prices, under the one of what was used. */
export const PRICES_PAGE = `${SETTINGS_PAGES.usage}.prices`

/** How many conversations or projects are listed at first. */
export const FIRST_LISTED = 5
/** How many come with every further lot. */
const LOT = 100

/** The time that is counted, but for days picked by hand. */
export type KeptRange = 'today' | 'week' | 'month' | 'all'
/** The times to pick from. */
export const KEPT_RANGES: readonly KeptRange[] = ['today', 'week', 'month', 'all']
const MEASURES: readonly Measure[] = ['tokens', 'cost']
const RANGE_KEY = 'oa.usage.range'
const MEASURE_KEY = 'oa.usage.measure'

/** The tables under 「哪些最费」. */
export type CostlyKind = 'conversations' | 'projects'

/** The pages: what was used, and what that costs. */
export type UsagePageName = 'usage' | 'prices'

/** The Host's methods, for the Host whose pages these are. */
export interface UsageRemote {
  setPrice(house: string, model: string, rate: OwnRate | null): Asked
  setSubscribed(house: string, isSubscribed: boolean): Asked
  setMoney(money: MoneyStyle): Asked
  retry(cli: string): Asked
}

/** What the model is made from. */
export interface UsageModelOptions {
  readonly remote: UsageRemote
  /** Take the numbers for a query, now and whenever they change; returns stopping it. */
  readonly followUsage: (query: UsageQuery, take: (report: UsageReport) => void) => () => void
  /** Take the prices, now and whenever they change; returns stopping it. */
  readonly followPrices: (take: (prices: PriceSettings) => void) => () => void
  readonly link: HostObservable<HostLinkStatus>
  /** Whether the settings are open. */
  readonly isOpen: HostObservable<boolean>
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>
  readonly language: () => string
  readonly openPage: (pageId: string, row?: string) => void
  /** Bring a conversation to the user, over the settings. */
  readonly showConversation: (id: string) => void
}

/** Numbers with what they were counted for. */
export interface Counted { readonly report: UsageReport; readonly query: UsageQuery }

/** What the pages draw. */
export interface UsageView {
  /** What the user looks at. The numbers for it may still be on their way. */
  readonly query: UsageQuery
  /** Undefined until the Host has told. */
  readonly counted: Counted | undefined
  readonly prices: PriceSettings | undefined
  /** The list of which more than the first few are shown. */
  readonly opened: ReadonlySet<CostlyKind>
  readonly isOffline: boolean
  /** What was not saved, and trying it again. */
  readonly failure: { readonly text: string; readonly retry: () => void } | undefined
  /** The house whose price is to be filled in, until its fields are there. */
  readonly askedHouse: string | undefined
  readonly language: string
}

/** A change to the prices that the Host has not told yet. */
interface Edit {
  readonly apply: (prices: PriceSettings) => PriceSettings
  isSaved: boolean
}

function withHouse(prices: PriceSettings, house: string, change: (known: HousePrices) => HousePrices): PriceSettings {
  return { ...prices, houses: prices.houses.map(known => known.house === house ? change(known) : known) }
}

function withRate({ own: _, ...price }: ModelPrice, rate: OwnRate | null): ModelPrice {
  return rate === null ? price : { ...price, own: rate }
}

function firstQuery(storage: UsageModelOptions['storage']): UsageQuery {
  const range = KEPT_RANGES.find(known => known === storage.getItem(RANGE_KEY)) ?? 'week'
  const measure = MEASURES.find(known => known === storage.getItem(MEASURE_KEY)) ?? 'tokens'
  return { range, filter: NO_FILTER, by: null, measure, limit: FIRST_LISTED }
}

/** The state of the Usage pages. */
export class UsageModel {
  private query: UsageQuery
  /** The time to go back to from days picked by hand. */
  private keptRange: UsageQuery['range']
  private counted: Counted | undefined
  private prices: PriceSettings | undefined
  private edits: readonly Edit[] = []
  private opened: ReadonlySet<CostlyKind> = new Set()
  private failure: UsageView['failure']
  private askedHouse: string | undefined
  private shownPage: UsagePageName | undefined
  private stopFollowing: (() => void) | undefined
  private readonly shown: ValueSource<UsageView>
  /** What the pages draw. */
  readonly view: HostObservable<UsageView>

  /** @param options - the Host's methods and what else the pages reach. */
  constructor(private readonly options: UsageModelOptions) {
    this.query = firstQuery(options.storage)
    this.keptRange = this.query.range
    this.shown = new ValueSource(this.draw())
    this.view = this.shown
  }

  /** Follow the link, and forget what was picked once the settings are closed. @returns stops it. */
  follow(): () => void {
    const { link, isOpen } = this.options
    const stops = [
      link.subscribe(this.refresh),
      isOpen.subscribe(() => {
        if (!isOpen.getSnapshot()) this.forget()
        this.followShown()
      }),
    ]
    this.refresh()
    return () => {
      stops.forEach((stop) => { stop() })
      this.shownPage = undefined
      this.followShown()
    }
  }

  /** Draw again, after something the model does not keep itself changed. */
  readonly refresh = (): void => {
    this.shown.set(this.draw())
  }

  /**
   * Have what a page draws followed, while the settings are open: a page stays where it is when they are closed.
   * @param page - the page that is there now.
   * @returns the page is gone.
   */
  readonly showPage = (page: UsagePageName): (() => void) => {
    this.shownPage = page
    this.followShown()
    return () => {
      if (this.shownPage !== page) return
      this.shownPage = undefined
      this.followShown()
    }
  }

  /** @param range - the time to count, kept for the next time. */
  readonly pickRange = (range: KeptRange): void => {
    this.keptRange = range
    this.options.storage.setItem(RANGE_KEY, range)
    this.look({ range })
  }

  /**
   * Count some days, or go back to the time before when those are counted already.
   * @param from - the first day.
   * @param to - the last.
   */
  readonly pickDays = (from: Day, to: Day): void => {
    const { range } = this.query
    const isPicked = typeof range === 'object' && range.from === from && range.to === to
    this.look({ range: isPicked ? this.keptRange : { from, to } })
  }

  /**
   * Filter by other things of a kind.
   * @param kind - the kind.
   * @param keys - what to filter by; none for all.
   */
  readonly pick = (kind: FilterKind, keys: readonly string[]): void => {
    this.filter(withPicked(this.query.filter, kind, keys, this.counted?.report.tree ?? {}))
  }

  /**
   * Pick one more thing of a kind, or let go of it.
   * @param kind - the kind.
   * @param key - the thing.
   */
  readonly toggle = (kind: FilterKind, key: string): void => {
    const picked = this.query.filter[kind]
    this.pick(kind, picked.includes(key) ? picked.filter(other => other !== key) : [...picked, key])
  }

  /** Look at everything again. */
  readonly clear = (): void => {
    this.filter(NO_FILTER)
  }

  /** @param by - what to split the chart and its table by. */
  readonly splitBy = (by: Dimension): void => {
    this.look({ by })
  }

  /** @param measure - what the chart and the tables go by, kept for the next time. */
  readonly goBy = (measure: Measure): void => {
    this.options.storage.setItem(MEASURE_KEY, measure)
    this.look({ measure })
  }

  /** @param kind - the table to list whole, or its first few again. */
  readonly openList = (kind: CostlyKind): void => {
    const opened = new Set(this.opened)
    if (!opened.delete(kind)) opened.add(kind)
    this.opened = opened
    this.look({ limit: opened.size === 0 ? FIRST_LISTED : Math.max(LOT, this.query.limit) })
  }

  /** List more, as the end of what is listed comes near. */
  readonly more = (): void => {
    this.look({ limit: this.query.limit + LOT })
  }

  /** @param cli - the CLI of which to read again what is missing. */
  readonly readAgain = (cli: string): void => {
    this.send(() => this.options.remote.retry(cli))
  }

  /** @param id - the conversation to go to. */
  readonly showConversation = (id: string): void => {
    this.options.showConversation(id)
  }

  /** @param house - whose price is to be filled in; the page of all of them when left out. */
  readonly fillPrices = (house?: string): void => {
    this.askedHouse = house
    this.refresh()
    this.options.openPage(PRICES_PAGE, house)
  }

  /** The fields that were asked for have the keyboard. */
  readonly askedIsShown = (): void => {
    this.askedHouse = undefined
    this.refresh()
  }

  /**
   * Say what a model costs.
   * @param house - whose it is.
   * @param model - the model.
   * @param rate - the price; null for the listed one.
   */
  readonly setPrice = (house: string, model: string, rate: OwnRate | null): void => {
    this.edit(prices => withHouse(prices, house, known => ({
      ...known, models: known.models.map(price => price.model === model ? withRate(price, rate) : price),
    })), () => this.options.remote.setPrice(house, model, rate))
  }

  /**
   * Say how a house charges.
   * @param house - the house.
   * @param isSubscribed - whether that is a subscription.
   */
  readonly setSubscribed = (house: string, isSubscribed: boolean): void => {
    this.edit(
      prices => withHouse(prices, house, known => ({ ...known, isSubscribed })),
      () => this.options.remote.setSubscribed(house, isSubscribed),
    )
  }

  /** @param change - what is different in how amounts are written. */
  readonly setMoney = (change: Partial<MoneyStyle>): void => {
    const { prices } = this.shown.getSnapshot()
    if (prices === undefined) return
    const money = { ...prices.money, ...change }
    this.edit(shown => ({ ...shown, money }), () => this.options.remote.setMoney(money))
  }

  private filter(filter: UsageFilter): void {
    this.look({ filter, by: null })
  }

  private look(change: Partial<UsageQuery>): void {
    this.query = { ...this.query, ...change }
    this.followShown()
    this.refresh()
  }

  private followShown(): void {
    this.stopFollowing?.()
    this.stopFollowing = this.options.isOpen.getSnapshot() ? this.followPage() : undefined
  }

  private followPage(): (() => void) | undefined {
    const { shownPage, query, options } = this
    if (shownPage === undefined) return undefined
    let isWanted = true
    // What was still on its way for something else is not taken.
    const taking = <Told>(take: (told: Told) => void) => (told: Told): void => {
      if (!isWanted) return
      take(told)
      this.refresh()
    }
    const stop = shownPage === 'usage' ? options.followUsage(query, taking((report) => { this.counted = { report, query } }))
      : options.followPrices(taking((prices) => {
        this.prices = prices
        this.edits = this.edits.filter(({ isSaved }) => !isSaved)
      }))
    return () => {
      isWanted = false
      stop()
    }
  }

  private forget(): void {
    this.query = { ...this.query, range: this.keptRange, filter: NO_FILTER, by: null, limit: FIRST_LISTED }
    this.opened = new Set()
    this.failure = undefined
    this.askedHouse = undefined
    this.counted = undefined
    this.refresh()
  }

  /** Show a change at once, as fields are filled in faster than each is saved. */
  private edit(apply: Edit['apply'], ask: () => Asked): void {
    const edit: Edit = { apply, isSaved: false }
    this.edits = [...this.edits, edit]
    this.send(async () => {
      try {
        const result = await ask()
        // What the Host tells next has it.
        edit.isSaved = result.ok
        return result
      } finally {
        if (!edit.isSaved) this.edits = this.edits.filter(other => other !== edit)
      }
    })
  }

  private send(ask: () => Asked): void {
    this.failure = undefined
    const fail = (text: string): void => {
      this.failure = { text, retry: () => { this.send(ask) } }
      this.refresh()
    }
    this.refresh()
    ask().then((result) => {
      if (!result.ok) fail(result.error.message)
    }, (error: unknown) => { fail(error instanceof Error ? error.message : String(error)) })
  }

  private draw(): UsageView {
    const { query, counted, prices, opened, failure, askedHouse, options } = this
    return {
      query, counted, prices: prices && this.edits.reduce((shown, { apply }) => apply(shown), prices), opened, failure, askedHouse,
      isOffline: options.link.getSnapshot().state !== 'connected', language: options.language(),
    }
  }
}
