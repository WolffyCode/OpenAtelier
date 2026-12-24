/**
 * Host half of the agent market: where skills, MCP servers and plugins for agents are fetched from, for every window.
 * What is added goes to the library of the agent directory, turned off; nothing that is fetched is run.
 * @module @openatelier/agent-market
 */
import { isAbsolute, join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import type {} from '@openatelier/agent-directory'
import type { HostId } from '@openatelier/agent-contracts/public'
import { sourceAddress } from './host/addresses.ts'
import { Catalog, untouched, type UsualSource } from './host/catalog.ts'
import { OA_AGENT_MARKET_BAD_SOURCE, OA_AGENT_MARKET_NO_DATA_ROOT } from './host/failures.ts'
import { Fetching } from './host/fetching.ts'
import { Repositories } from './host/git.ts'
import { AgentMarket } from './host/market.ts'
import { Pictures } from './host/pictures.ts'
import { SourceReader } from './host/source-reader.ts'
import { SourceStore } from './host/source-store.ts'
import { type AddedId, type AgentMarketFrame, MARKET_KINDS, type MarketItem, type ServerPage, type SourceInput, type SourceResult } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The agent market of this Host. */
    oaAgentMarket: AgentMarketService
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_LARGEST = 200 * 1024 * 1024
const DEFAULT_STALL_TIMEOUT_MS = 30_000
const MIN_INTERVAL_MS = 1000

/** Where things come from and how much is fetched. */
export interface Config {
  /** The sources the application comes with. The user may change, turn off and remove them. */
  sources: {
    /** Tells it from the others; stays the same when its address changes. */
    id: string
    /** Its name: one text, or one per language with `en`. */
    name: string | Record<string, string>
    /** The address of the repository or registry. */
    url: string
    /** What is taken from it. */
    kinds: (typeof MARKET_KINDS[number])[]
  }[]
  /** Milliseconds after which a source is read again. */
  refreshMs: number
  /** The most bytes fetched for one plugin, skill or listing. */
  maxBytes: number
  /** Milliseconds without a byte after which a download is given up. */
  stallTimeoutMs: number
}

function usualSource({ id, name, url, kinds }: Config['sources'][number]): UsualSource {
  const { en, ...others } = typeof name === 'string' ? { en: name } : name
  if (en === undefined || kinds.length === 0 || sourceAddress(url) !== url) {
    throw new HarnessError(`agent-market: the source ${id} needs an English name, something to fetch and an https address`, OA_AGENT_MARKET_BAD_SOURCE)
  }
  return { id, url, kinds, name: { ...others, en } }
}

/** The agent market as windows reach it. */
export default class AgentMarketService extends TypertRemoteService {
  static inject = ['subprocess', 'oaExtensionLibrary', 'oaHostSource']
  static Config: z<Config> = z.object({
    sources: z.array(z.object({
      id: z.string().required(), name: z.union([z.string(), z.dict(z.string())]).required(), url: z.string().required(),
      kinds: z.array(z.union([...MARKET_KINDS])).required(),
    })).default([]),
    refreshMs: z.natural().min(MIN_INTERVAL_MS).default(DAY_MS),
    maxBytes: z.natural().min(1).default(DEFAULT_LARGEST),
    stallTimeoutMs: z.natural().min(MIN_INTERVAL_MS).default(DEFAULT_STALL_TIMEOUT_MS),
  })

  private market: AgentMarket | undefined

  /**
   * @param ctx - deployment context.
   * @param config - where things come from.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'oaAgentMarket')
  }

  protected async [Service.init](): Promise<void> {
    const { ctx, config } = this
    const dataRoot = process.env.OA_DATA_ROOT
    if (dataRoot === undefined || !isAbsolute(dataRoot)) throw new HarnessError('agent-market: OA_DATA_ROOT is required', OA_AGENT_MARKET_NO_DATA_ROOT)
    const root = join(dataRoot, 'oa', 'market')
    const log = (message: string, error: unknown): void => { ctx.logger.warn(`agent-market: ${message}`, error) }
    const usual = config.sources.map(usualSource)
    const { stallTimeoutMs, maxBytes, refreshMs } = config
    const repositories = new Repositories(ctx.subprocess, join(root, 'repositories'), { maxBytes, stallTimeoutMs })
    const pictures = new Pictures(join(root, 'pictures'), stallTimeoutMs)
    const fetching = new Fetching(repositories, join(root, 'incoming'))
    await Promise.all([repositories.clean(), fetching.clean()])
    const store = await SourceStore.open(join(root, 'sources.json'), untouched(usual))
    const now = (): number => Date.now()
    const reader = new SourceReader({ repositories, pictures, stallTimeoutMs, now })
    const catalog = new Catalog({ store, usual, reader, root: join(root, 'listings'), changed: () => { this.market?.sourcesChanged() }, log })
    await catalog.open()
    const market = new AgentMarket({ catalog, store, reader, fetching, pictures, library: ctx.oaExtensionLibrary, refreshMs, now, log })
    this.market = market
    ctx.effect(() => {
      const watching = market.watch().catch((error: unknown) => { log('What is added is not followed any more', error) })
      return async () => {
        market.close()
        await watching
      }
    }, 'agent-market: jobs and downloads')
    ctx.effect(() => {
      const timer = setInterval(() => { if (market.hasAdded()) void market.check(false) }, refreshMs)
      timer.unref()
      return () => { clearInterval(timer) }
    }, 'agent-market: newer versions')
  }

  /**
   * Follow the sources, what is being fetched and what is newer.
   * @param hostId - the Host whose market it is.
   * @param signal - ends it.
   * @returns everything, then what changes.
   */
  @Remote({ mode: 'stream' })
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<AgentMarketFrame> {
    return this.of(hostId).follow(signal)
  }

  /**
   * Read the sources, as the user looks at them.
   * @param hostId - the Host.
   * @param isAsked - the user asked for it; else only those not read for long are read.
   */
  @Remote
  async check(hostId: HostId, isAsked: boolean): Promise<void> {
    await this.of(hostId).check(isAsked)
  }

  /**
   * List what a source has.
   * @param hostId - the Host.
   * @param sourceId - the source.
   * @returns everything; of a registry only its first servers.
   */
  @Remote
  items(hostId: HostId, sourceId: string): Promise<readonly MarketItem[]> {
    return Promise.resolve(this.of(hostId).items(sourceId))
  }

  /**
   * Ask a registry for servers.
   * @param hostId - the Host.
   * @param sourceId - the source.
   * @param search - a part of their names, empty for all.
   * @param from - where the page begins, from the page before; null for the first.
   * @param signal - ends the asking.
   * @returns the page.
   */
  @Remote
  async servers(hostId: HostId, sourceId: string, search: string, from: string | null, signal: AbortSignal): Promise<ServerPage> {
    return this.of(hostId).servers(sourceId, search, from ?? undefined, signal)
  }

  /**
   * The picture of an item.
   * @param hostId - the Host.
   * @param sourceId - its source.
   * @param id - the item.
   * @param signal - ends the fetching.
   * @returns it as a `data:` address, or null when there is none.
   */
  @Remote
  async picture(hostId: HostId, sourceId: string, id: string, signal: AbortSignal): Promise<string | null> {
    return await this.of(hostId).picture(sourceId, id, signal) ?? null
  }

  /**
   * Fetch and add an item.
   * @param hostId - the Host.
   * @param sourceId - its source.
   * @param id - the item.
   */
  @Remote
  add(hostId: HostId, sourceId: string, id: string): Promise<void> {
    this.of(hostId).add(sourceId, id)
    return Promise.resolve()
  }

  /**
   * Fetch what the source has now in place of something added.
   * @param hostId - the Host.
   * @param id - what was added.
   * @param agreed - the fingerprint of a newer version the user has seen, or null.
   */
  @Remote
  update(hostId: HostId, id: AddedId, agreed: string | null): Promise<void> {
    this.of(hostId).update(id, agreed ?? undefined)
    return Promise.resolve()
  }

  /**
   * Try a failed job again.
   * @param hostId - the Host.
   * @param id - the job.
   */
  @Remote
  retry(hostId: HostId, id: string): Promise<void> {
    this.of(hostId).retry(id)
    return Promise.resolve()
  }

  /**
   * Give up a job, or put a failed one away.
   * @param hostId - the Host.
   * @param id - the job.
   */
  @Remote
  cancel(hostId: HostId, id: string): Promise<void> {
    this.of(hostId).cancel(id)
    return Promise.resolve()
  }

  /**
   * Add or change a source, once it was read.
   * @param hostId - the Host.
   * @param input - as the user wrote it.
   * @param signal - ends the reading.
   * @returns what became of it.
   */
  @Remote
  async saveSource(hostId: HostId, input: SourceInput, signal: AbortSignal): Promise<SourceResult> {
    return this.of(hostId).saveSource(input, signal)
  }

  /**
   * Forget a source.
   * @param hostId - the Host.
   * @param id - the source.
   */
  @Remote
  async removeSource(hostId: HostId, id: string): Promise<void> {
    await this.of(hostId).removeSource(id)
  }

  /**
   * Put one of the application's sources back.
   * @param hostId - the Host.
   * @param id - the source.
   */
  @Remote
  async restoreSource(hostId: HostId, id: string): Promise<void> {
    await this.of(hostId).restoreSource(id)
  }

  /**
   * List a source or not.
   * @param hostId - the Host.
   * @param id - the source.
   * @param isOn - whether it is listed.
   */
  @Remote
  async turnSource(hostId: HostId, id: string, isOn: boolean): Promise<void> {
    await this.of(hostId).turnSource(id, isOn)
  }

  /**
   * Put the sources in an order.
   * @param hostId - the Host.
   * @param ids - the sources.
   */
  @Remote
  async orderSources(hostId: HostId, ids: readonly string[]): Promise<void> {
    await this.of(hostId).orderSources(ids)
  }

  private of(hostId: HostId): AgentMarket {
    if (this.ctx.oaHostSource.local().id !== hostId) throw new RemoteError('gateway/bad-request', 'agent market: there is no such Host', {})
    if (this.market === undefined) throw new RemoteError('gateway/internal', 'agent market: not started', {})
    return this.market
  }
}
