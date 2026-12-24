/** The market of this Host: its sources, what is being fetched, and what the sources have newer than what was added. @module */
import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { ExtensionLibrary, NewerVersion } from '@openatelier/agent-contracts/host'
import type { McpServerId, PluginId, SkillId } from '@openatelier/agent-contracts/extensions'
import { JobQueue, type JobRun, type JobSteps } from '@openatelier/plugin-market/host/jobs'
import { StateFollowers } from '@openatelier/plugin-market/host/state-followers'
import {
  type AddedId, type AgentMarketFrame, type AgentMarketState, jobIdOf, type MarketDone, type MarketFailure, type MarketItem,
  type MarketNews, type ServerPage, type SourceInput, type SourceResult,
} from '../types.ts'
import { sourceAddress } from './addresses.ts'
import type { Catalog } from './catalog.ts'
import { failureOf, MarketError } from './failures.ts'
import { type Fetching, originOf } from './fetching.ts'
import { type ListedItem, shownItem } from './listing.ts'
import type { Pictures } from './pictures.ts'
import { mayShow, registryPage, registryServer } from './registry.ts'
import type { SourceReader } from './source-reader.ts'
import type { SourceStore } from './source-store.ts'

/** What the market works with. */
export interface AgentMarketOptions {
  readonly catalog: Catalog
  readonly store: SourceStore
  readonly reader: SourceReader
  readonly fetching: Fetching
  readonly pictures: Pictures
  readonly library: ExtensionLibrary
  /** How old a listing may be when somebody looks at the market, in ms. */
  readonly refreshMs: number
  readonly now: () => number
  readonly log: (message: string, error: unknown) => void
}

/** An item, and where it is from. */
interface Found { readonly sourceId: string; readonly item: ListedItem }

type Added = ReturnType<ExtensionLibrary['added']>[number]

/** Servers of registries that were shown are remembered, up to this many. */
const MOST_SEEN = 5000

/** The state every window follows, and what they ask for. */
export class AgentMarket {
  private readonly followers = new StateFollowers<AgentMarketState>()
  private readonly jobs = new JobQueue<'add' | 'update', MarketFailure>(() => { this.show({ jobs: this.jobs.list() }) }, failureOf)
  private readonly closing = new AbortController()
  /** Servers of registries, which no listing holds, by {@link jobIdOf}. */
  private readonly seen = new Map<string, ListedItem>()
  /** What a newer version does, by what it would replace, with the revision that was looked at. */
  private readonly newer = new Map<AddedId, { readonly revision: string; readonly version: NewerVersion }>()
  /** The newest revision of what no listing tells it of. */
  private readonly newest = new Map<AddedId, ListedItem | null>()
  private checking: Promise<void> | undefined
  private checkedAt: number | undefined
  private lastDone: MarketDone | undefined

  /** @param options - what it works with. */
  constructor(private readonly options: AgentMarketOptions) {}

  /** Follow what is added and removed elsewhere, which decides what there is news of. */
  async watch(): Promise<void> {
    for await (const _state of this.options.library.follow(this.closing.signal)) this.show({ news: this.news() })
  }

  /** End everything. */
  close(): void {
    this.closing.abort()
    this.jobs.close()
    this.followers.close()
  }

  /**
   * Follow the market. Sources that were not looked at for long are read.
   * @param signal - ends it.
   * @returns everything, then what changes.
   */
  async *follow(signal: AbortSignal): AsyncIterable<AgentMarketFrame> {
    const changes = this.followers.follow(signal)[Symbol.asyncIterator]()
    // Asked for before the state is read, so no change falls between them.
    let next = changes.next()
    yield { type: 'baseline', value: this.state() }
    void this.check(false)
    for (let change = await next; change.done !== true; change = await next) {
      next = changes.next()
      yield { type: 'change', value: change.value }
    }
  }

  /** Whether anything came from a source. */
  hasAdded(): boolean {
    return this.options.library.added().length > 0
  }

  /** The sources' own state changed. */
  readonly sourcesChanged = (): void => { this.show(this.sourceState()) }

  /**
   * Read the sources again.
   * @param isAsked - the user asked; else only those not read for long.
   */
  async check(isAsked: boolean): Promise<void> {
    const { catalog, refreshMs, now, log } = this.options
    this.checking ??= (async () => {
      const isDue = (readAt: number): boolean => isAsked || now() - readAt > refreshMs
      const { signal } = this.closing
      await catalog.refresh(isDue, signal)
      await this.askForNewest(isAsked, signal)
    })().catch((error: unknown) => { log('Looking for newer versions failed', error) }).finally(() => {
      this.checking = undefined
      this.checkedAt = now()
      this.show({ isChecking: false, checkedAt: this.checkedAt, ...this.sourceState() })
    })
    this.show({ isChecking: true })
    await this.checking
  }

  /** @param sourceId - a source. @returns what it has, without the servers of a registry. */
  items(sourceId: string): MarketItem[] {
    const items = this.options.catalog.listing(sourceId)?.items ?? []
    return items.map(item => shownItem(sourceId, item))
  }

  /**
   * Ask a registry for a page of its servers.
   * @param sourceId - the source.
   * @param search - a part of their names, empty for all.
   * @param from - where the page begins, from the page before.
   * @param signal - ends the asking.
   * @returns the page.
   */
  async servers(sourceId: string, search: string, from: string | undefined, signal: AbortSignal): Promise<ServerPage> {
    const { catalog, reader } = this.options
    const source = catalog.source(sourceId)
    if (source === undefined || !source.kinds.includes('mcp')) return { items: [] }
    const { items, next } = await registryPage(reader.registry(source.url, signal), search, from)
    for (const item of items) this.remember(sourceId, item)
    return { items: items.map(item => shownItem(sourceId, item)), ...next === undefined ? {} : { next } }
  }

  /**
   * The picture of an item.
   * @param sourceId - its source.
   * @param id - the item.
   * @param signal - ends the fetching.
   * @returns it as a `data:` address; undefined when there is none.
   */
  async picture(sourceId: string, id: string, signal: AbortSignal): Promise<string | undefined> {
    const icon = this.itemOf(sourceId, id)?.icon
    const url = this.options.catalog.source(sourceId)?.url
    if (icon === undefined || url === undefined || icon.kind === 'address' && !mayShow({ url }, icon.url)) return undefined
    return this.options.pictures.read(icon, signal)
  }

  /**
   * Fetch and add an item, once the jobs before are done.
   * @param sourceId - its source.
   * @param id - the item.
   */
  add(sourceId: string, id: string): void {
    if (this.addedFrom(sourceId, id) !== undefined) return
    this.jobs.add(jobIdOf({ sourceId, id }), 'add', this.bringing(() => this.current(sourceId, id)))
  }

  /**
   * Fetch what the source has now in place of something added, once the jobs before are done.
   * @param id - what was added.
   * @param agreed - the fingerprint of a newer version the user has seen.
   */
  update(id: AddedId, agreed: string | undefined): void {
    this.jobs.add(id, 'update', this.bringing(async () => {
      const added = this.options.library.added().find(entry => entry.id === id)
      if (added === undefined) throw new MarketError('not-found', 'It was removed')
      const { sourceId, entryId } = added.market
      return this.current(sourceId, this.nameNow(sourceId, entryId) ?? entryId)
    }, id, agreed))
  }

  /** Try a failed job again. @param id - the job. */
  retry(id: string): void {
    this.jobs.retry(id, false)
  }

  /** Give up a job, or put a failed one away. @param id - the job. */
  cancel(id: string): void {
    this.jobs.cancel(id)
  }

  /**
   * Add or change a source. It is read first, and kept only when it has what is wanted of it.
   * @param input - as the user wrote it.
   * @param signal - ends the reading.
   * @returns what became of it.
   */
  async saveSource({ id: given, url: written, kinds, name }: SourceInput, signal: AbortSignal): Promise<SourceResult> {
    const { catalog, store, reader } = this.options
    const url = sourceAddress(written)
    if (url === undefined || kinds.length === 0) return { kind: 'bad-address' }
    if (store.sources.some(source => source.url === url && source.id !== given)) return { kind: 'known' }
    const before = given === undefined ? undefined : catalog.source(given)
    const isRead = before?.url === url && before.kinds.length === kinds.length && before.kinds.every(kind => kinds.includes(kind))
    const id = given ?? randomUUID()
    const title = name.trim() === '' ? posix.basename(url) : name.trim()
    // The application's own name of a source follows the interface language, until the user gives it another.
    const isOwnName = before !== undefined && before.name === undefined && name.trim() === ''
    const next = { id, url, kinds: [...kinds], isOn: before?.isOn ?? true, ...isOwnName ? {} : { name: title } }
    if (!isRead) {
      try {
        const { listing, missing, found } = await reader.read({ url, kinds }, undefined, signal)
        if (missing.length > 0) return { kind: 'lacks', missing, found }
        await catalog.take(id, listing)
      } catch (error) {
        const found = await reader.others({ url, kinds }, error, signal)
        if (found.length > 0) return { kind: 'lacks', missing: kinds, found }
        return { kind: 'unreadable', failure: failureOf(error).failure }
      }
    }
    await store.update((sources) => {
      if (given === undefined) return [...sources, next]
      return sources.map(source => (source.id === id ? next : source))
    })
    this.sourcesChanged()
    return { kind: 'saved' }
  }

  /** Forget a source; what came from it stays. @param id - the source. */
  async removeSource(id: string): Promise<void> {
    await this.options.store.update(sources => sources.filter(source => source.id !== id))
    await this.options.catalog.forget(id)
    this.sourcesChanged()
  }

  /** Put one of the application's sources back, at the end. @param id - the source. */
  async restoreSource(id: string): Promise<void> {
    const source = this.options.catalog.removed().find(entry => entry.id === id)
    if (source === undefined) return
    await this.options.store.update(sources => [...sources, { id, url: source.url, kinds: [...source.kinds], isOn: true }])
    this.sourcesChanged()
    void this.check(false)
  }

  /** @param id - a source. @param isOn - whether it is listed. */
  async turnSource(id: string, isOn: boolean): Promise<void> {
    await this.options.store.update(sources => sources.map(source => (source.id === id ? { ...source, isOn } : source)))
    this.sourcesChanged()
    if (isOn) void this.check(false)
  }

  /** @param ids - the sources in their new order; one that is not named keeps its place after them. */
  async orderSources(ids: readonly string[]): Promise<void> {
    const placeOf = (id: string): number => (ids.includes(id) ? ids.indexOf(id) : ids.length)
    await this.options.store.update(sources => [...sources].sort((a, b) => placeOf(a.id) - placeOf(b.id)))
    this.sourcesChanged()
  }

  private state(): AgentMarketState {
    const { checkedAt, lastDone } = this
    return {
      ...this.sourceState(), isChecking: this.checking !== undefined, jobs: this.jobs.list(),
      ...checkedAt === undefined ? {} : { checkedAt }, ...lastDone === undefined ? {} : { lastDone },
    }
  }

  private sourceState(): Pick<AgentMarketState, 'sources' | 'removedSources' | 'news'> {
    const { catalog } = this.options
    return { sources: catalog.sources(), removedSources: catalog.removed().map(({ id, name }) => ({ id, name })), news: this.news() }
  }

  private show(change: Partial<AgentMarketState>): void {
    this.followers.push(change)
  }

  private remember(sourceId: string, item: ListedItem): void {
    const key = jobIdOf({ sourceId, id: item.id })
    this.seen.delete(key)
    this.seen.set(key, item)
    const [oldest] = this.seen.keys()
    if (this.seen.size > MOST_SEEN && oldest !== undefined) this.seen.delete(oldest)
  }

  private itemOf(sourceId: string, id: string): ListedItem | undefined {
    return this.options.catalog.item(sourceId, id) ?? this.seen.get(jobIdOf({ sourceId, id }))
  }

  private addedFrom(sourceId: string, id: string): Added | undefined {
    return this.options.library.added().find(({ market }) => market.sourceId === sourceId && market.entryId === id)
  }

  /** The name an item goes by now; undefined when its source took it back. */
  private nameNow(sourceId: string, id: string): string | undefined {
    const { items = [], renames = {} } = this.options.catalog.listing(sourceId) ?? {}
    let name: string | null | undefined = id
    // Renamings may follow on one another, and a list by a stranger may lead them in a circle.
    for (let step = 0; step < Object.keys(renames).length && typeof name === 'string' && !items.some(item => item.id === name); step++) name = renames[name]
    return typeof name === 'string' && items.some(item => item.id === name) ? name : undefined
  }

  private async current(sourceId: string, id: string): Promise<Found> {
    const item = this.itemOf(sourceId, id)
    if (item !== undefined) return { sourceId, item }
    const source = this.options.catalog.source(sourceId)
    const server = source?.kinds.includes('mcp') === true
      ? await registryServer(this.options.reader.registry(source.url, this.closing.signal), id)
      : undefined
    if (server === undefined) throw new MarketError('not-found', `The source has no ${id} any more`)
    return { sourceId, item: server }
  }

  private bringing(find: () => Promise<Found>, replaces?: AddedId, agreed?: string): JobRun {
    return async (steps) => {
      steps.enter('downloading', 0)
      const found = await find()
      const { item } = found
      const adoption = item.kind === 'mcp'
        ? await this.adoptServer(found, replaces as McpServerId | undefined, agreed)
        : await this.adoptPackage(found, steps, replaces as PluginId | SkillId | undefined, agreed)
      if (adoption.kind === 'refused') throw new MarketError(adoption.why, adoption.detail)
      if (adoption.kind === 'differs') {
        const revision = await this.options.fetching.revisionOf(item, steps.signal)
        if (replaces !== undefined) this.newer.set(replaces, { revision, version: adoption.newer })
        this.show({ news: this.news() })
        return
      }
      this.newer.delete(adoption.id)
      this.newest.delete(adoption.id)
      const { sequence } = this.lastDone ?? { sequence: 0 }
      this.lastDone = { sequence: sequence + 1, kind: replaces === undefined ? 'add' : 'update', id: adoption.id, title: item.title }
      this.show({ lastDone: this.lastDone, news: this.news() })
    }
  }

  private adoptServer({ sourceId, item }: Found, replaces: McpServerId | undefined, agreed: string | undefined) {
    const { server, variables = [], needs = [] } = item
    if (server === undefined) throw new MarketError('unusable', `${item.id} says neither how it is run nor where it is`)
    return this.options.library.adoptServer({
      market: originOf(sourceId, item), name: item.id.split('/').at(-1) ?? item.id, transport: { ...server, variables }, needs,
    }, replaces, agreed)
  }

  private adoptPackage({ sourceId, item }: Found, steps: JobSteps, replaces: PluginId | SkillId | undefined, agreed: string | undefined) {
    const onProgress = (percent: number): void => { steps.enter('downloading', percent) }
    return this.options.fetching.bring(sourceId, item, { signal: steps.signal, onProgress }, ({ directory, market }) => {
      steps.enter('checking')
      steps.commit()
      return this.options.library.adoptPackage({
        kind: item.kind === 'skill' ? 'skill' : 'plugin', directory, market,
        ...replaces === undefined ? {} : { replaces }, ...agreed === undefined ? {} : { agreed },
      })
    })
  }

  /** Registries and repositories without a fixed commit are asked about what was added from them. */
  private async askForNewest(isAsked: boolean, signal: AbortSignal): Promise<void> {
    const { catalog, reader, fetching, library, log } = this.options
    const asked = library.added().filter(({ id }) => isAsked || !this.newest.has(id))
    await Promise.all(asked.map(async ({ id, kind, market }) => {
      const source = catalog.source(market.sourceId)
      const listed = catalog.item(market.sourceId, market.entryId)
      if (source?.isOn !== true || kind !== 'mcp' && listed?.revision !== '') return
      try {
        if (kind === 'mcp') {
          const server = await registryServer(reader.registry(source.url, signal), market.entryId)
          this.newest.set(id, server ?? null)
          if (server !== undefined) this.remember(market.sourceId, server)
        } else if (listed !== undefined) this.newest.set(id, { ...listed, revision: await fetching.revisionOf(listed, signal) })
      } catch (error) {
        const { failure } = failureOf(error)
        if (failure === 'not-found' && kind === 'mcp') this.newest.set(id, null)
        else log(`${market.entryId} could not be asked for`, error)
      }
    }))
  }

  private news(): MarketNews[] {
    return this.options.library.added().flatMap(({ id, market }): MarketNews[] => {
      const { sourceId, entryId, revision } = market
      const source = this.options.catalog.source(sourceId)
      if (source?.isOn !== true) return []
      const asked = this.newest.get(id)
      const name = this.nameNow(sourceId, entryId)
      const listed = asked === undefined && name !== undefined ? this.options.catalog.item(sourceId, name) : asked
      const isGone = listed === null || listed === undefined && this.options.catalog.isFresh(sourceId) && !source.kinds.includes('mcp')
      if (isGone) return [{ id, isGone: true }]
      if (listed === undefined || listed.revision === '' || listed.revision === revision) return []
      const looked = this.newer.get(id)
      return [{
        id, version: listed.version === '' ? listed.revision.slice(0, 7) : listed.version,
        ...looked?.revision === listed.revision ? { newer: looked.version } : {},
      }]
    })
  }
}
