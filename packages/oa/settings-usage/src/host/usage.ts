/** Answers the pages: what was used, out of the ledger, and what it costs, by the user's settings. */
import { homedir } from 'node:os'
import type { CallTokens } from '@openatelier/agent-contracts/host'
import type { CliSettings, ModelsSettings } from '@openatelier/settings-models/types'
import {
  type Dimension, type HousePrices, type ModelPrice, type MoneyStyle, type OwnRate, type PriceSettings, totalOf, type UsageCli,
  type UsageConversation, type UsageFilling, type UsageHouse, type UsageQuery, type UsageReport, type UsageTable,
} from '../types.ts'
import { clockOf, dayOf, monthStart, Quarters } from './calendar.ts'
import { ranked } from './colors.ts'
import { hostOfGone, type HouseLook, houseOf, isAccount, lookOf, lookOfGone } from './houses.ts'
import type { House, Ledger } from './ledger.ts'
import { type Levels, levelsOf } from './levels.ts'
import { hasCheapHours, listedName, listedRate, officialRate, type Rate } from './prices.ts'
import type { Filling, Recorder } from './recorder.ts'
import { type Counted, countUsage } from './report.ts'

/** What the user pays for a model of a house. A kind that is not filled in is null, and there is no price until all are. */
export interface OwnPrice extends OwnRate {
  /** Host name of the provider's address, or the CLI and the provider's id for an account. */
  readonly house: string
  /** The model's id. */
  readonly model: string
}

/** The user's settings, read anew each time. */
export interface UsageSettings {
  readonly prices: () => readonly OwnPrice[]
  /** The houses the user said are on a subscription or not. */
  readonly subscriptions: () => Readonly<Record<string, boolean>>
  readonly money: () => MoneyStyle
}

/** The levels stay as they are for a month. */
interface KeptLevels { readonly month: number; readonly levels: Levels }

const levelsNote = 'levels'
const ordersNote = 'orders'
const yearDays = 365

/** What is counted over everything there is, whatever a page asks for. */
interface Survey {
  readonly totals: Readonly<Record<Dimension, Map<string, number>>>
  readonly days: Map<number, number>
  /** The models of each house. */
  readonly models: Map<string, Set<string>>
}

function isWhole(price: OwnRate): price is OwnRate & Rate {
  return price.input !== null && price.cacheRead !== null && price.cacheWrite !== null && price.output !== null
}

/** Puts the ledger, the conversations, the model providers and the user's settings together. */
export class Usage {
  private readonly quarters = new Quarters()
  private settings: ModelsSettings = { clis: [] }
  private looks = new Map<string, HouseLook>()
  /** The host name whose price list goes for a house. */
  private hosts = new Map<string, string>()
  private readonly configuredModels = new Map<string, Set<string>>()
  private modelNames = new Map<string, string>()
  private surveyed: Survey | undefined
  private keptLevels: KeptLevels | undefined

  /** @param ledger The calls.
   * @param recorder Knows the conversations and what is missing.
   * @param own The user's settings.
   */
  constructor(private readonly ledger: Ledger, private readonly recorder: Recorder, private readonly own: UsageSettings) {
    ledger.subscribe(() => { this.surveyed = undefined })
  }

  /** Whether enough is known to answer. */
  get isReady(): boolean { return this.recorder.conversations !== undefined }

  /** @param settings The model providers, as they are now. */
  take(settings: ModelsSettings): void {
    this.settings = settings
    this.looks = new Map()
    this.hosts = new Map()
    this.modelNames = new Map()
    this.configuredModels.clear()
    for (const cli of settings.clis) {
      for (const provider of cli.providers) {
        const { house, host } = houseOf(cli, provider)
        if (!this.looks.has(house)) this.looks.set(house, lookOf(cli, provider))
        this.hosts.set(house, host)
        const models = this.configuredModels.get(house) ?? new Set()
        this.configuredModels.set(house, models)
        for (const { id, name } of provider.models) {
          models.add(id)
          if (name !== '' && !this.modelNames.has(id)) this.modelNames.set(id, name)
        }
      }
    }
    this.priceEarlier()
  }

  /** @param house A house.
   * @param modelId A model of it.
   * @param call A call.
   * @returns What it costs: the user's own price, or else the listed one.
   */
  rateOf(house: string, modelId: string, call: CallTokens & { readonly at: number }): Rate | undefined {
    const own = this.own.prices().find(price => price.house === house && price.model === modelId)
    if (own !== undefined && isWhole(own)) return own
    return officialRate(this.hostOf(house), modelId, call)
  }

  /** Gives calls without a price the one that is known by now. */
  priceEarlier(): void {
    for (const unpriced of this.ledger.unpriced()) {
      const house = this.ledger.houses.get(unpriced.house)?.house
      if (house !== undefined) this.ledger.price(unpriced, call => this.rateOf(house, unpriced.modelId, call))
    }
  }

  /** @param query What the page asks for.
   * @returns Everything it shows.
   */
  report(query: UsageQuery): UsageReport {
    const now = new Date()
    const today = dayOf(now)
    const money = this.own.money()
    const counted = countUsage({
      slots: { [Symbol.iterator]: () => this.ledger.slots() }, houses: this.ledger.houses, quarters: this.quarters,
      now: today * 24 + now.getHours(), folderOf: id => this.recorder.conversations?.get(id)?.cwd ?? '',
      isSubscribed: house => this.isSubscribed(house), showsEstimate: money.showsEstimate, orders: this.orders(),
    }, query)
    const filling = this.recorder.progress
    return {
      ...counted, countedAt: clockOf(now), levels: this.levels(monthStart(today)), money, names: this.namesFor(counted, query),
      filling: filling === undefined ? null : fillingShown(filling),
      gaps: [...this.recorder.gaps()].map(([cli, { kind, since }]) => ({ cli, kind, since: clockOf(new Date(since)) })),
    }
  }

  /** @returns Every house with what its models cost, the ones paid by use first. */
  prices(): PriceSettings {
    const { models: used } = this.survey()
    const houses = new Set([...this.looks.keys(), ...used.keys()])
    const listed = [...houses].map((house): HousePrices => {
      const host = this.hostOf(house)
      const models = new Set([...used.get(house) ?? [], ...this.configuredModels.get(house) ?? []])
      return {
        house, ...this.houseShown(house), clis: this.clisOf(house), hasCheapHours: hasCheapHours(host),
        models: [...models].map(model => this.modelPrice(house, host, model)),
      }
    })
    return {
      money: this.own.money(), clis: this.clisShown(),
      houses: listed.toSorted((left, right) => Number(left.isSubscribed) - Number(right.isSubscribed)),
    }
  }

  private modelPrice(house: string, host: string, model: string): ModelPrice {
    const own = this.own.prices().find(price => price.house === house && price.model === model)
    const listed = listedRate(host, model)
    return {
      model, name: this.modelName(model), ...listed === undefined ? {} : { listed },
      ...own === undefined ? {} : { own: { input: own.input, cacheRead: own.cacheRead, cacheWrite: own.cacheWrite, output: own.output } },
    }
  }

  private isSubscribed(house: string): boolean {
    return this.own.subscriptions()[house] ?? isAccount(house)
  }

  private clisOf(house: string): string[] {
    const configured = this.settings.clis.flatMap(cli => cli.providers.map(provider => houseOf(cli, provider)))
    const all: House[] = [...configured, ...this.ledger.houses.values()]
    return [...new Set(all.filter(one => one.house === house).map(({ cli }) => cli))]
  }

  private clisShown(): Record<string, UsageCli> {
    return Object.fromEntries(this.settings.clis.map(({ id, name, icon }) => [id, { name, ...icon === undefined ? {} : { icon } }]))
  }

  private houseShown(house: string): UsageHouse {
    const gone = this.lastKnown(house)
    const look = this.looks.get(house) ?? lookOfGone(gone, this.cliOf(gone))
    return { ...look, isSubscribed: this.isSubscribed(house) }
  }

  private hostOf(house: string): string {
    const gone = this.lastKnown(house)
    return this.hosts.get(house) ?? hostOfGone(gone, this.cliOf(gone))
  }

  /** A house as calls were recorded last. */
  private lastKnown(house: string): House {
    return [...this.ledger.houses.values()].findLast(one => one.house === house) ?? { cli: '', house, name: house }
  }

  private cliOf({ cli }: House): CliSettings | undefined {
    return this.settings.clis.find(({ id }) => id === cli)
  }

  private modelName(id: string): string {
    return this.modelNames.get(id) ?? listedName(id) ?? id
  }

  private namesFor({ conversations, projects }: Counted, { filter }: UsageQuery): UsageReport['names'] {
    const { totals } = this.survey()
    const keysIn = (table: UsageTable) => table.rows.map(({ key }) => key)
    const shown = (id: string): [string, UsageConversation][] => {
      const entry = this.recorder.conversations?.get(id)
      return entry === undefined ? [] : [[id, { title: entry.title, cwd: entry.cwd, path: shortPath(entry.cwd) }]]
    }
    return {
      clis: this.clisShown(),
      houses: Object.fromEntries([...totals.house.keys()].map(house => [house, this.houseShown(house)])),
      models: Object.fromEntries([...totals.model.keys()].map(id => [id, this.modelName(id)])),
      conversations: Object.fromEntries([...keysIn(conversations), ...filter.conversations].flatMap(shown)),
      projects: Object.fromEntries([...keysIn(projects), ...filter.projects].map(path => [path, shortPath(path)])),
    }
  }

  private survey(): Survey {
    if (this.surveyed) return this.surveyed
    const survey: Survey = { totals: { cli: new Map(), house: new Map(), model: new Map() }, days: new Map(), models: new Map() }
    const add = <Key>(totals: Map<Key, number>, key: Key, tokens: number) => { totals.set(key, (totals.get(key) ?? 0) + tokens) }
    for (const slot of this.ledger.slots()) {
      const house = this.ledger.houses.get(slot.house)
      if (house === undefined || slot.calls === 0) continue
      const tokens = totalOf(slot)
      add(survey.totals.cli, house.cli, tokens)
      add(survey.totals.house, house.house, tokens)
      add(survey.totals.model, slot.modelId, tokens)
      add(survey.days, Math.floor(this.quarters.hourOf(slot.quarter) / 24), tokens)
      survey.models.set(house.house, (survey.models.get(house.house) ?? new Set()).add(slot.modelId))
    }
    this.surveyed = survey
    return survey
  }

  /** The order colors go by is kept as it was first found, and what is new comes behind it. */
  private orders(): Record<Dimension, string[]> {
    const { totals } = this.survey()
    const first = { cli: this.settings.clis.map(({ id }) => id), house: [], model: [] }
    const kept = (this.ledger.note(ordersNote) ?? first) as Record<Dimension, string[]>
    const orders = { cli: ranked(kept.cli, totals.cli), house: ranked(kept.house, totals.house), model: ranked(kept.model, totals.model) }
    const hasNews = (['cli', 'house', 'model'] as const).some(kind => orders[kind].length > kept[kind].length)
    // While earlier conversations are still being read, what is used most is not known yet.
    if (hasNews && this.recorder.progress === undefined) this.ledger.keep(ordersNote, orders)
    return orders
  }

  private levels(month: number): Levels {
    const isFilling = this.recorder.progress !== undefined
    const kept = this.keptLevels ?? this.ledger.note(levelsNote) as KeptLevels | undefined
    if (!isFilling && kept?.month === month) {
      this.keptLevels = kept
      return kept.levels
    }
    const usual = [...this.survey().days].filter(([day]) => day >= month - yearDays && day < month)
    const levels = levelsOf(usual.map(([, tokens]) => tokens))
    if (!isFilling) this.ledger.keep(levelsNote, { month, levels })
    return levels
  }
}

function fillingShown({ done, total, reached }: Filling): UsageFilling {
  return { done, total, reached: reached === undefined ? null : dayOf(new Date(reached)) }
}

/** @param path A folder.
 * @returns It with `~` for the home folder.
 */
function shortPath(path: string): string {
  const home = homedir()
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}
