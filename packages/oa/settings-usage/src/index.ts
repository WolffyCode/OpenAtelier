/**
 * Keeps a ledger of the model calls of every conversation on this Host, whichever CLI made them.
 * @module @openatelier/settings-usage
 */
import { isAbsolute, join } from 'node:path'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { HarnessError } from '@deepseek-ai/dsh-error'
import z from '@deepseek-ai/schemastery'
import type { ModelCall } from '@openatelier/agent-contracts/host'
import type {} from '@openatelier/agent-directory'
import type {} from '@openatelier/settings-models'
import { houseOf, type KnownHouse } from './host/houses.ts'
import { Ledger } from './host/ledger.ts'
import { officialRate, type Rate } from './host/prices.ts'
import { Recorder } from './host/recorder.ts'

/** The machine code of a deployment without a place for the ledger. */
export const OA_USAGE_NO_ROOT = 'OA_USAGE_NO_ROOT'

/** Cordis plugin name. */
export const name = 'oaUsage'
/** The conversations, and the model providers they are on. */
export const inject = ['oaHostSource', 'oaAgentDirectory', 'oaModels']

/** What the user pays for a model of a provider, in US dollars for a million tokens. */
export interface OwnPrice extends Rate {
  /** Host name of the provider's address, or the CLI's and the provider's id for one that is signed in to. */
  house: string
  /** The model's id. */
  model: string
}

/** The user's prices, and how often calls are read. */
export interface Config {
  /** In place of the listed ones. A change goes for calls from then on, and for earlier ones that had no price. */
  prices: Volatile<OwnPrice[]>
  /** Milliseconds from the end of a turn until its calls are read. */
  settleMs: number
  /** Milliseconds between two readings of a turn that runs. */
  liveMs: number
  /** Milliseconds until a conversation that could not be read is tried again. */
  retryMs: number
}

const dollars = z.number().min(0).required()

/** The user's prices, and how often calls are read. */
export const Config = z.object({
  prices: z.array(z.object({
    house: z.string().required(), model: z.string().required(), input: dollars, cacheRead: dollars, cacheWrite: dollars, output: dollars,
  })).default([]).volatile(),
  settleMs: z.natural().default(500),
  liveMs: z.natural().min(1).default(20_000),
  retryMs: z.natural().min(1).default(300_000),
})

/** @returns Where the ledger is. */
function ledgerPath(): string {
  const { OA_DATA_ROOT: root } = process.env
  if (root === undefined || !isAbsolute(root)) throw new HarnessError('settings-usage: OA_DATA_ROOT is required', OA_USAGE_NO_ROOT)
  return join(root, 'oa', 'usage.sqlite')
}

/**
 * Keep the ledger while the plugin is there.
 * @param ctx - deployment context.
 * @param config - the user's prices, and how often to read.
 */
export function apply(ctx: Context, config: Config): void {
  const hostId = ctx.oaHostSource.local().id
  const ledger = new Ledger(ledgerPath())
  const rateOf = (house: Pick<KnownHouse, 'house' | 'host'>, modelId: string, call: Parameters<typeof officialRate>[2]): Rate | undefined => {
    const own = config.prices.get().find(price => price.house === house.house && price.model === modelId)
    return own ?? officialRate(house.host, modelId, call)
  }
  const report = (error: unknown): void => { ctx.logger.warn('The model calls of a conversation were not read', error) }
  const recorder = new Recorder({
    directory: ctx.oaAgentDirectory, hostId, ledger, report, rateOf: (house, call: ModelCall) => rateOf(house, call.modelId, call),
  }, config)
  /** Where each provider's price list is. */
  let hosts: ReadonlyMap<string, string> = new Map()
  const priceEarlier = (): void => {
    for (const unpriced of ledger.unpriced()) {
      const house = ledger.houses.get(unpriced.house)
      if (house === undefined) continue
      const host = hosts.get(`${house.cli}\n${house.house}`) ?? ''
      ledger.price(unpriced, call => rateOf({ house: house.house, host }, unpriced.modelId, call))
    }
  }
  ctx.on('loader/volatile-update', priceEarlier)
  ctx.effect(() => {
    const lifetime = new AbortController()
    const { signal } = lifetime
    const known = Promise.withResolvers<undefined>()
    const following = async (): Promise<void> => {
      for await (const settings of ctx.oaModels.follow(hostId, signal)) {
        const houses = settings.clis.flatMap(cli => cli.providers.map(provider => houseOf(cli, provider)))
        hosts = new Map(houses.map(({ cli, house, host }) => [`${cli}\n${house}`, host]))
        recorder.take(settings)
        priceEarlier()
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
  }, 'settings-usage: ledger')
}
