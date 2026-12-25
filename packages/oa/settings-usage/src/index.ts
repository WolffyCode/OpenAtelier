/**
 * Keeps a ledger of the model calls of every conversation on this Host, whichever CLI made them, and answers the Usage
 * pages of the settings from it.
 * @module @openatelier/settings-usage
 */
import { EventEmitter, once } from 'node:events'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-config-editor'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import type { HostId } from '@openatelier/agent-contracts/public'
import type {} from '@openatelier/agent-directory'
import type {} from '@openatelier/settings-models'
import { Ledger } from './host/ledger.ts'
import { Recorder } from './host/recorder.ts'
import { type OwnPrice, Usage } from './host/usage.ts'
import type { MoneyStyle, OwnRate, PriceSettings, UsageQuery, UsageReport } from './types.ts'

export type * from './types.ts'
export type { OwnPrice } from './host/usage.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** What the conversations of this Host used. */
    oaUsage: UsageService
  }
}

/** The machine code of a deployment without a place for the ledger, or without this plugin's row. */
export const OA_USAGE_DEPLOYMENT = 'OA_USAGE_DEPLOYMENT'

/** The user's settings, and how often calls are read. */
export interface Config {
  /** In place of the listed prices. A change goes for calls from then on, and for earlier ones that had no price. */
  prices: Volatile<OwnPrice[]>
  /** Whether a house is on a subscription, by its address or account. Accounts are and addresses are not when absent. */
  subscriptions: Volatile<Record<string, boolean>>
  /** The currency amounts are written in. */
  currency: Volatile<MoneyStyle['currency']>
  /** Yuan for a US dollar. */
  yuanPerDollar: Volatile<number>
  /** Say what subscriptions would cost by the listed prices, beside what is paid. */
  showsEstimate: Volatile<boolean>
  /** Milliseconds from the end of a turn until its calls are read. */
  settleMs: number
  /** Milliseconds between two readings of a turn that runs. */
  liveMs: number
  /** Milliseconds until a conversation that could not be read is tried again. */
  retryMs: number
  /** Milliseconds between two reports to a page while calls keep coming. */
  reportMs: number
}

const packageName = '@openatelier/settings-usage'
const dollars = z.union([z.number().min(0), z.const(null)]).default(null)
/** The page says until when it counts, and a day may end. */
const minuteMs = 60_000
/** Calls came in, or how far they are read. */
const counted = 'counted'
/** The user set something, who waits for it. */
const set = 'set'

/** What the user wants done with a change of the configuration. */
type Edit = (config: Record<string, unknown>) => Record<string, unknown>

/** @returns Where the ledger is. */
function ledgerPath(): string {
  const { OA_DATA_ROOT: root } = process.env
  if (root === undefined || !isAbsolute(root)) throw new HarnessError('settings-usage: OA_DATA_ROOT is required', OA_USAGE_DEPLOYMENT)
  return join(root, 'oa', 'usage.sqlite')
}

/** What was used and what it costs, as windows reach it. */
export default class UsageService extends TypertRemoteService {
  static inject = ['configEditor', 'oaHostSource', 'oaAgentDirectory', 'oaModels']

  /** The user's settings, and how often calls are read. */
  static Config = z.object({
    prices: z.array(z.object({
      house: z.string().required(), model: z.string().required(), input: dollars, cacheRead: dollars, cacheWrite: dollars, output: dollars,
    })).default([]).volatile(),
    subscriptions: z.dict(z.boolean()).default({}).volatile(),
    currency: z.union(['CNY', 'USD'] as const).default('CNY').volatile(),
    yuanPerDollar: z.number().min(0.01).default(7).volatile(),
    showsEstimate: z.boolean().default(false).volatile(),
    settleMs: z.natural().default(500),
    liveMs: z.natural().min(1).default(20_000),
    retryMs: z.natural().min(1).default(300_000),
    reportMs: z.natural().default(1000),
  })

  private readonly recorder: Recorder
  private readonly usage: Usage
  private readonly changes = new EventEmitter().setMaxListeners(0)

  /**
   * @param ctx - deployment context.
   * @param config - the user's settings, and how often to read.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'oaUsage')
    const hostId = ctx.oaHostSource.local().id
    const ledger = new Ledger(ledgerPath())
    this.recorder = new Recorder({
      directory: ctx.oaAgentDirectory, hostId, ledger, rateOf: ({ house }, call) => this.usage.rateOf(house, call.modelId, call),
      report: (error) => { ctx.logger.warn('The model calls of a conversation were not read', error) },
    }, config)
    this.usage = new Usage(ledger, this.recorder, {
      prices: () => config.prices.get(), subscriptions: () => config.subscriptions.get(), money: () => this.money(),
    })
    const tell = (): void => { this.changes.emit(counted) }
    ledger.subscribe(tell)
    this.recorder.subscribe(tell)
    ctx.on('loader/volatile-update', () => {
      this.usage.priceEarlier()
      this.changes.emit(set)
    })
    ctx.effect(() => this.run(hostId, ledger), 'settings-usage: ledger')
  }

  /**
   * Follow what was used.
   * @param hostId - the Host.
   * @param query - what is counted and how it is split.
   * @param signal - ends it.
   * @returns the numbers, now and after each change.
   */
  @Remote({ mode: 'stream' })
  follow(hostId: HostId, query: UsageQuery, signal: AbortSignal): AsyncIterable<UsageReport> {
    this.require(hostId)
    return this.told(() => this.usage.report(query), signal)
  }

  /**
   * Follow the prices.
   * @param hostId - the Host.
   * @param signal - ends it.
   * @returns all of them, now and after each change.
   */
  @Remote({ mode: 'stream' })
  followPrices(hostId: HostId, signal: AbortSignal): AsyncIterable<PriceSettings> {
    this.require(hostId)
    return this.told(() => this.usage.prices(), signal)
  }

  /**
   * Say what a model costs.
   * @param hostId - the Host.
   * @param house - the company or account it is used at.
   * @param model - the model.
   * @param rate - US dollars for a million tokens; null to go by the listed price again.
   */
  @Remote
  async setPrice(hostId: HostId, house: string, model: string, rate: OwnRate | null): Promise<void> {
    this.require(hostId)
    await this.edit((config) => {
      const others = (config.prices as OwnPrice[] | undefined ?? []).filter(price => price.house !== house || price.model !== model)
      return { ...config, prices: rate === null ? others : [...others, { house, model, ...rate }] }
    })
  }

  /**
   * Say whether a company or account is on a subscription. It goes for earlier calls as well.
   * @param hostId - the Host.
   * @param house - the company or account.
   * @param isSubscribed - whether it is.
   */
  @Remote
  async setSubscribed(hostId: HostId, house: string, isSubscribed: boolean): Promise<void> {
    this.require(hostId)
    await this.edit(config => ({
      ...config, subscriptions: { ...config.subscriptions as Record<string, boolean> | undefined, [house]: isSubscribed },
    }))
  }

  /**
   * Say how amounts of money are written.
   * @param hostId - the Host.
   * @param money - the currency, the exchange rate and whether subscriptions are estimated.
   */
  @Remote
  async setMoney(hostId: HostId, money: MoneyStyle): Promise<void> {
    this.require(hostId)
    const { currency, rate: yuanPerDollar, showsEstimate } = money
    await this.edit(config => ({ ...config, currency, yuanPerDollar, showsEstimate }))
  }

  /**
   * Try again to read the calls that are missing.
   * @param hostId - the Host.
   * @param cli - the CLI they are of.
   */
  @Remote
  retry(hostId: HostId, cli: string): Promise<void> {
    this.require(hostId)
    this.recorder.retry(cli)
    return Promise.resolve()
  }

  private require(hostId: HostId): void {
    if (this.ctx.oaHostSource.local().id !== hostId) throw new RemoteError('gateway/bad-request', 'usage: there is no such Host', {})
  }

  private money(): MoneyStyle {
    const { currency, yuanPerDollar, showsEstimate } = this.config
    return { currency: currency.get(), rate: yuanPerDollar.get(), showsEstimate: showsEstimate.get() }
  }

  private async edit(change: Edit): Promise<void> {
    const { configEditor } = this.ctx
    const row = configEditor.entries().find(({ options }) => options.name === packageName)
    if (row === undefined) throw new HarnessError('settings-usage: its row is not part of this deployment', OA_USAGE_DEPLOYMENT)
    await configEditor.editRow(row, change)
  }

  private async *told<Answer>(answer: () => Answer, signal: AbortSignal): AsyncGenerator<Answer> {
    while (!signal.aborted) {
      const answered = new AbortController()
      const waiting = { signal: AbortSignal.any([signal, answered.signal]) }
      const rest = this.usage.isReady ? this.config.reportMs : 0
      // Armed before answering, so a change meanwhile is not missed. Many calls may come at once, but the user waits for
      // what they set.
      const news = Promise.race([once(this.changes, counted, waiting), delay(minuteMs, undefined, waiting)])
        .then(() => delay(rest, undefined, waiting)).catch(() => undefined)
      const change = Promise.race([news, once(this.changes, set, waiting).catch(() => undefined)])
      try {
        if (this.usage.isReady) yield answer()
        await change
      } finally {
        answered.abort()
      }
    }
  }

  private run(hostId: HostId, ledger: Ledger): () => Promise<void> {
    const { ctx, recorder, usage } = this
    const lifetime = new AbortController()
    const { signal } = lifetime
    const known = Promise.withResolvers<undefined>()
    const following = async (): Promise<void> => {
      for await (const settings of ctx.oaModels.follow(hostId, signal)) {
        recorder.take(settings)
        usage.take(settings)
        known.resolve(undefined)
      }
    }
    // Which provider a call went to is settled as it is written, so nothing is read before they are known.
    const recording = async (): Promise<void> => {
      await known.promise
      await recorder.run(signal)
    }
    const running = Promise.all([following(), recording()]).catch((error: unknown) => {
      if (!signal.aborted) ctx.logger.error('Model calls are not recorded any more', error)
    })
    return async () => {
      lifetime.abort()
      known.resolve(undefined)
      await running
      ledger.close()
    }
  }
}
