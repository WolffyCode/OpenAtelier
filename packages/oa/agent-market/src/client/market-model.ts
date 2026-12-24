/**
 * What the page of the agent market shows and does in one window: the Host's market and what was added on it, what is open
 * over the page, and the user's wishes, sent to the Host.
 * @module
 */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type {
  ExtensionPlaces, ExtensionState, McpServerEntry, McpServerId, McpServerInput, PluginEntry, PluginId, PluginPreview, SkillEntry, SkillId,
  SkillPreview,
} from '@openatelier/agent-contracts/extensions'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import type {
  AddedId, AgentMarketFrame, AgentMarketState, MarketDone, MarketItem, MarketJob, MarketSource, ServerPage, SourceInput, SourceResult,
} from '../types.ts'
import { type Feed, Feeds } from './feeds.ts'
import type { AgentMarketLocaleKey } from './locales.ts'
import { addedThings, jobOf, listedThings, type Thing } from './things.ts'

type Asked<T> = Promise<RemoteResult<T>>

/** The Host's methods, for the Host whose page it is. */
export interface MarketRemote {
  check(isAsked: boolean): Asked<void>
  items(sourceId: string): Asked<readonly MarketItem[]>
  servers(sourceId: string, search: string, from: string | null, signal: AbortSignal): Asked<ServerPage>
  picture(sourceId: string, id: string): Asked<string | null>
  add(sourceId: string, id: string): Asked<void>
  update(id: AddedId, agreed: string | null): Asked<void>
  retry(id: string): Asked<void>
  cancel(id: string): Asked<void>
  saveSource(input: SourceInput, signal: AbortSignal): Asked<SourceResult>
  removeSource(id: string): Asked<void>
  restoreSource(id: string): Asked<void>
  turnSource(id: string, isOn: boolean): Asked<void>
  orderSources(ids: readonly string[]): Asked<void>
}

/** What the Host does with what was added. */
export interface LibraryRemote {
  inspectPlugin(path: string): Asked<PluginPreview>
  addPlugin(path: string, fingerprint: string): Asked<PluginEntry>
  removePlugin(id: PluginId): Asked<void>
  inspectSkill(path: string): Asked<SkillPreview>
  addSkill(path: string, fingerprint: string): Asked<SkillEntry>
  removeSkill(id: SkillId): Asked<void>
  saveMcpServer(input: McpServerInput): Asked<McpServerEntry>
  fillMcpServer(id: McpServerId, values: Readonly<Record<string, string>>): Asked<void>
  removeMcpServer(id: McpServerId): Asked<void>
}

/** A source in the interface language. */
export type ShownSource = Omit<MarketSource, 'name'> & { readonly name: string }

/** A directory that was looked into, to be copied or not. */
export type OpenedDirectory = {
  /** What it takes the place of. */
  readonly replaces?: Thing
  /** Why it was not copied, once that was tried. */
  readonly failure?: string
} & (
  | { readonly kind: 'plugin'; readonly preview: PluginPreview } | { readonly kind: 'skill'; readonly preview: SkillPreview }
)

/** Why a directory the user chose cannot be used. */
export interface RefusedDirectory {
  readonly kind: 'plugin' | 'skill'
  readonly path: string
  readonly reason?: string
}

/** What the page draws. */
export interface AgentMarketView {
  /** The Host's state has not come yet. */
  readonly isLoading: boolean
  readonly isOffline: boolean
  readonly sources: readonly ShownSource[]
  readonly removedSources: readonly { readonly id: string; readonly name: string }[]
  readonly isChecking: boolean
  readonly checkedAt?: number
  /** What each source that is on has; the first servers of a registry. Absent while it is not known. */
  readonly listed: ReadonlyMap<string, readonly Thing[]>
  readonly feeds: ReadonlyMap<string, Feed>
  readonly added: readonly Thing[]
  /** Where on the Host things go; absent while it is not known. */
  readonly places?: ExtensionPlaces
  readonly agents: readonly AgentEntry[]
  readonly jobs: ReadonlyMap<string, MarketJob>
  /** The thing opened over the page. */
  readonly opened?: Thing
  readonly openedDirectory?: OpenedDirectory
  readonly refused?: RefusedDirectory
  /** The thing about to be removed. */
  readonly removing?: Thing
  /** The server being written: one that is there, or a new one. */
  readonly writing?: McpServerEntry | 'new'
  readonly areSourcesOpen: boolean
  /** One line about what was just done. */
  readonly said?: string
}

/** What the model is made from. */
export interface AgentMarketModelOptions {
  readonly market: MarketRemote
  readonly library: LibraryRemote
  readonly agents: HostObservable<readonly AgentEntry[]>
  readonly link: HostObservable<HostLinkStatus>
  readonly t: (key: AgentMarketLocaleKey, values?: Readonly<Record<string, string | number>>) => string
  readonly resolve: (text: LocalizedText) => string
  /** Ask for a directory of the Host's computer; undefined when the user picks none. */
  readonly pickDirectory: (kind: 'plugin' | 'skill') => Promise<string | undefined>
  /** Show what was added. */
  readonly goToAdded: () => void
  readonly copy: (text: string) => Promise<boolean>
  readonly report: (message: string, error: unknown) => void
}

const NOTHING: AgentMarketState = { sources: [], removedSources: [], isChecking: false, jobs: [], news: [] }
const SAID_MS = 4000

/** The Host's own words for why it did not do something, only in English. */
function reasonIn(details: object): string | undefined {
  return 'reason' in details && typeof details.reason === 'string' ? details.reason : undefined
}

/** The state of the page in one window. */
export class AgentMarketModel {
  readonly view: ValueSource<AgentMarketView>
  private state: AgentMarketState | undefined
  private kept: ExtensionState | undefined
  private readonly items = new Map<string, { readonly edition: number; readonly items?: readonly MarketItem[] }>()
  private readonly pictures = new Map<string, Promise<string | undefined>>()
  private readonly feeds: Feeds
  private openedKey: string | undefined
  /** What is open stays drawn while a search moves on. */
  private openedThing: Thing | undefined
  private openedDirectory: OpenedDirectory | undefined
  private refused: RefusedDirectory | undefined
  private removingId: AddedId | undefined
  private writing: AgentMarketView['writing']
  private areSourcesOpen = false
  private said: string | undefined
  private saidTimer: ReturnType<typeof setTimeout> | undefined

  /** @param options - the Host, the interface language and what the window can do. */
  constructor(private readonly options: AgentMarketModelOptions) {
    this.feeds = new Feeds((...asked) => options.market.servers(...asked), () => { this.refresh() })
    this.view = new ValueSource(this.draw())
  }

  /** Take a frame of the market. @param frame - the whole state, or what changed of it. */
  take(frame: AgentMarketFrame): void {
    const before = this.state
    this.state = frame.type === 'baseline' ? frame.value : { ...before ?? NOTHING, ...frame.value }
    const { lastDone, sources } = this.state
    if (before !== undefined && lastDone !== undefined && lastDone.sequence !== before.lastDone?.sequence) this.say(this.wordsOf(lastDone))
    for (const source of sources) this.readItems(source)
    this.refresh()
  }

  /** Take what the Host keeps. @param state - everything that was added. */
  takeAdded(state: ExtensionState): void {
    this.kept = state
    this.refresh()
  }

  /** Draw again, after the language, an agent or the link changed. */
  readonly refresh = (): void => { this.view.set(this.draw()) }

  /** @returns stops following the link and the agents, and what is under way. */
  follow(): () => void {
    const releases = [this.options.link.subscribe(this.refresh), this.options.agents.subscribe(this.refresh)]
    return () => {
      for (const release of releases) release()
      this.feeds.stop()
      clearTimeout(this.saidTimer)
    }
  }

  /** The page was opened: read the sources that were not looked at for long. Until then none is asked for anything. */
  readonly arrive = (): void => { void this.ask(this.options.market.check(false)) }

  /** Read the sources again because the user asked. */
  readonly checkNow = (): void => {
    this.feeds.forget()
    void this.ask(this.options.market.check(true))
  }

  /** Look at a search in some registries. @param sourceIds - the registries. @param search - what is typed. */
  readonly lookAt = (sourceIds: readonly string[], search: string): void => { this.feeds.look(sourceIds, search) }

  /** Show more of a search in a registry. @param sourceId - the registry. @param search - what is typed. */
  readonly more = (sourceId: string, search: string): void => { this.feeds.more(sourceId, search) }

  /**
   * The picture a source gives a thing.
   * @param sourceId - its source.
   * @param id - the item.
   * @returns it as an address to show; undefined when there is none.
   */
  readonly picture = (sourceId: string, id: string): Promise<string | undefined> => {
    const key = `${sourceId}\n${id}`
    const known = this.pictures.get(key)
    if (known !== undefined) return known
    const asked = this.options.market.picture(sourceId, id).then(result => (result.ok ? result.value ?? undefined : undefined))
    this.pictures.set(key, asked)
    return asked
  }

  /** Open a thing over the page. @param key - the thing. */
  readonly open = (key: string): void => {
    this.openedKey = key
    this.openedThing = this.find(key)
    this.refresh()
  }

  /** Copy where something is on the Host. @param path - the path. */
  readonly copyPath = async (path: string): Promise<void> => {
    const { copy, t } = this.options
    this.say(t(await copy(path) ? 'said.pathCopied' : 'said.pathNotCopied'))
  }

  /** Fetch and add the thing that is open. */
  readonly addOpened = (): void => {
    const item = this.openedThing?.item
    if (item !== undefined) void this.ask(this.options.market.add(item.sourceId, item.id))
  }

  /** Take over what the source has now. @param id - what was added. */
  readonly update = (id: string): void => { void this.ask(this.options.market.update(id as AddedId, null)) }

  /** Take over a newer version that does something else, as it was shown. @param thing - the thing. */
  readonly agree = ({ added }: Thing): void => {
    if (added !== undefined) void this.ask(this.options.market.update(added.id, added.news?.newer?.fingerprint ?? null))
  }

  /** Take over every newer version that does nothing else than the one in use, and point at the others. */
  readonly updateAll = (): void => {
    const waiting = this.updatable()
    for (const { added } of waiting) if (added?.news?.newer === undefined && added !== undefined) this.update(added.id)
    const different = waiting.find(({ added }) => added?.news?.newer !== undefined)
    if (different !== undefined) this.say(this.options.t('said.look', { name: different.title }))
  }

  /** @returns the things with a newer version nothing is being done about. */
  updatable(): readonly Thing[] {
    const { added, jobs } = this.view.getSnapshot()
    return added.filter(thing => thing.added?.news?.version !== undefined && jobOf(thing, jobs) === undefined)
  }

  /** Give up a job, or put a failed one away. @param id - the job. */
  readonly cancel = (id: string): void => { void this.ask(this.options.market.cancel(id)) }

  /** Try a failed job again. @param id - the job. */
  readonly retry = (id: string): void => { void this.ask(this.options.market.retry(id)) }

  /** Close what is open over the page; the question about removing first. */
  readonly close = (): void => {
    if (this.removingId !== undefined) this.removingId = undefined
    else {
      this.openedKey = undefined
      this.openedThing = undefined
      this.openedDirectory = undefined
      this.refused = undefined
      this.writing = undefined
      this.areSourcesOpen = false
    }
    this.refresh()
  }

  /** The page is left: nothing stays open. */
  readonly leave = (): void => {
    this.removingId = undefined
    this.said = undefined
    this.feeds.stop()
    this.close()
  }

  /** Ask whether to remove something. @param id - what was added. */
  readonly askRemove = (id: string): void => {
    this.removingId = id as AddedId
    this.refresh()
  }

  /** Remove what was asked about. */
  readonly remove = async (): Promise<void> => {
    const { removing } = this.view.getSnapshot()
    if (removing?.added === undefined) return
    const { kind, title, added: { id } } = removing
    const { library, t } = this.options
    this.removingId = undefined
    this.close()
    const removed = {
      plugin: () => library.removePlugin(id as PluginId), skill: () => library.removeSkill(id as SkillId),
      mcp: () => library.removeMcpServer(id as McpServerId),
    }[kind]
    if (await this.ask(removed())) this.say(t('said.removed', { name: title }))
  }

  /** Let the user choose a directory and look into it. @param kind - what it should hold. */
  readonly pick = async (kind: 'plugin' | 'skill'): Promise<void> => {
    const path = await this.options.pickDirectory(kind)
    if (path !== undefined) await this.look(kind, path)
  }

  /** Look into the directory a thing was copied from again. @param thing - the thing. */
  readonly lookAgain = (thing: Thing): void => {
    const path = thing.added?.path
    if (path !== undefined && thing.kind !== 'mcp') void this.look(thing.kind, path, thing)
  }

  /** Copy the directory that was looked into. */
  readonly copyOpened = async (): Promise<void> => {
    const opened = this.openedDirectory
    if (opened === undefined) return
    const { library, t, goToAdded } = this.options
    const { path, fingerprint, name } = opened.preview
    const result = await (opened.kind === 'plugin' ? library.addPlugin(path, fingerprint) : library.addSkill(path, fingerprint))
    if (!result.ok) {
      const known: Partial<Record<string, AgentMarketLocaleKey>> = { 'oa/conflict': 'refused.taken', 'oa/stale': 'refused.changed' }
      this.openedDirectory = { ...opened, failure: t(known[result.error.code] ?? 'failed', { name }) }
      this.refresh()
      return
    }
    this.close()
    this.say(t(opened.replaces === undefined ? 'said.copied' : 'said.replaced', { name }))
    goToAdded()
  }

  /** Write a new server, or change one. @param server - one that is there. */
  readonly write = (server?: McpServerEntry): void => {
    this.close()
    this.writing = server ?? 'new'
    this.refresh()
  }

  /**
   * Keep the server that was written.
   * @param input - as the user wrote it.
   * @returns what is wrong with it; undefined once it is kept.
   */
  readonly save = async (input: Omit<McpServerInput, 'enabled'>): Promise<'taken' | 'refused' | undefined> => {
    const { library, t, goToAdded } = this.options
    const before = this.kept?.mcpServers.find(({ id }) => id === input.id)
    const result = await library.saveMcpServer({ ...input, enabled: before?.enabled ?? false })
    // The codes of the agent directory are its own, not those every client knows.
    if (!result.ok) return (result.error.code as string) === 'oa/conflict' ? 'taken' : 'refused'
    this.close()
    this.say(before === undefined ? t('said.kept', { name: input.name }) : t('said.saved'))
    goToAdded()
    return undefined
  }

  /** Give a server what it needs. @param id - the server. @param values - by the names it asks by. */
  readonly fill = async (id: string, values: Readonly<Record<string, string>>): Promise<void> => {
    if (await this.ask(this.options.library.fillMcpServer(id as McpServerId, values))) this.say(this.options.t('said.filled'))
  }

  /** Show the sources. */
  readonly openSources = (): void => {
    this.areSourcesOpen = true
    this.refresh()
  }

  /**
   * Keep a source, which the Host reads first.
   * @param input - as the user wrote it.
   * @param signal - gives it up.
   * @returns what became of it; undefined when the Host did not answer.
   */
  readonly saveSource = async (input: SourceInput, signal: AbortSignal): Promise<SourceResult | undefined> => {
    const result = await this.options.market.saveSource(input, signal)
    if (!result.ok) {
      if (!signal.aborted) this.options.report('The source was not saved', result.error)
      return undefined
    }
    if (result.value.kind === 'saved') this.say(this.options.t(input.id === undefined ? 'said.sourceAdded' : 'said.sourceSaved'))
    return result.value
  }

  /** Forget a source. @param id - the source. */
  readonly removeSource = (id: string): void => { void this.ask(this.options.market.removeSource(id)) }

  /** Put one of the application's sources back. @param id - the source. */
  readonly restoreSource = (id: string): void => { void this.ask(this.options.market.restoreSource(id)) }

  /** List a source or not. @param id - the source. @param isOn - whether it is listed. */
  readonly turnSource = (id: string, isOn: boolean): void => {
    this.edit(sources => sources.map(source => (source.id === id ? { ...source, isOn } : source)))
    void this.ask(this.options.market.turnSource(id, isOn))
  }

  /** Put the sources in an order. @param ids - the sources. */
  readonly orderSources = (ids: readonly string[]): void => {
    this.edit(sources => [...sources].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)))
    void this.ask(this.options.market.orderSources(ids))
  }

  /** Show at once what the Host is about to be asked for. */
  private edit(change: (sources: readonly MarketSource[]) => readonly MarketSource[]): void {
    if (this.state === undefined) return
    this.state = { ...this.state, sources: change(this.state.sources) }
    this.refresh()
  }

  private async look(kind: 'plugin' | 'skill', path: string, replaces?: Thing): Promise<void> {
    const { library, report } = this.options
    this.close()
    if (kind === 'plugin') {
      const result = await library.inspectPlugin(path)
      if (result.ok) this.openedDirectory = { kind, preview: result.value, ...replaces === undefined ? {} : { replaces } }
      else this.refuse(kind, path, result.error)
    } else {
      const result = await library.inspectSkill(path)
      if (result.ok) this.openedDirectory = { kind, preview: result.value, ...replaces === undefined ? {} : { replaces } }
      else this.refuse(kind, path, result.error)
    }
    if (this.refused !== undefined) report('The directory cannot be used', this.refused.reason)
    this.refresh()
  }

  private refuse(kind: 'plugin' | 'skill', path: string, { details }: { readonly details: object }): void {
    const reason = reasonIn(details)
    this.refused = { kind, path, ...reason === undefined ? {} : { reason } }
  }

  private readItems({ id, edition, isOn }: MarketSource): void {
    if (!isOn || this.items.get(id)?.edition === edition) return
    const before = this.items.get(id)?.items
    this.items.set(id, { edition, ...before === undefined ? {} : { items: before } })
    void this.options.market.items(id).then((result) => {
      if (this.items.get(id)?.edition !== edition) return
      if (result.ok) this.items.set(id, { edition, items: result.value })
      else this.items.delete(id)
      this.refresh()
    })
  }

  private async ask(answer: Asked<void>): Promise<boolean> {
    const result = await answer
    if (result.ok) return true
    this.options.report('The Host did not do it', result.error)
    this.say(this.options.t('failed'))
    return false
  }

  private say(text: string): void {
    clearTimeout(this.saidTimer)
    this.said = text
    this.saidTimer = setTimeout(() => {
      this.said = undefined
      this.refresh()
    }, SAID_MS)
    this.refresh()
  }

  private wordsOf({ kind, title }: MarketDone): string {
    return this.options.t(kind === 'add' ? 'said.added' : 'said.updated', { name: title })
  }

  /** The thing of a key, wherever it is listed. */
  private find(key: string | undefined): Thing | undefined {
    if (key === undefined) return undefined
    const { listed, feeds, added } = this.view.getSnapshot()
    const shown = [...listed.values()].flat().find(thing => thing.key === key) ?? added.find(thing => thing.key === key)
    return shown ?? listedThings([...feeds.values()].flatMap(({ items }) => items), added).find(thing => thing.key === key)
  }

  /** The open thing as it is now: what was added of it may have come or gone meanwhile. */
  private openedNow(added: readonly Thing[], listed: ReadonlyMap<string, readonly Thing[]>): Thing | undefined {
    const { openedThing, openedKey } = this
    if (openedThing === undefined) return undefined
    const own = added.find(thing => thing.key === openedKey)
    if (own !== undefined) return own
    if (openedThing.item === undefined) return undefined
    const item = listed.get(openedThing.item.sourceId)?.find(thing => thing.key === openedKey)?.item ?? openedThing.item
    return listedThings([item], added)[0]
  }

  private draw(): AgentMarketView {
    const { link, agents, resolve } = this.options
    const { sources, removedSources, isChecking, jobs, news } = this.state ?? NOTHING
    const linkState = link.getSnapshot().state
    const added = this.kept === undefined ? [] : addedThings(this.kept, news)
    const listed = new Map(sources.filter(({ isOn }) => isOn).flatMap(({ id, state }) => {
      const items = this.items.get(id)?.items
      return items === undefined || state === 'loading' || state === 'none' ? [] : [[id, listedThings(items, added)] as const]
    }))
    const opened = this.openedNow(added, listed)
    const removing = added.find(thing => thing.key === this.removingId)
    const readAt = sources.flatMap(source => (source.isOn && source.readAt !== undefined ? [source.readAt] : []))
    return {
      isLoading: this.state === undefined || this.kept === undefined, isOffline: linkState === 'reconnecting' || linkState === 'failed',
      sources: sources.map(source => ({ ...source, name: resolve(source.name) })),
      removedSources: removedSources.map(({ id, name }) => ({ id, name: resolve(name) })),
      isChecking, listed, feeds: this.feeds.all(), added, agents: agents.getSnapshot(), jobs: new Map(jobs.map(job => [job.id, job])),
      areSourcesOpen: this.areSourcesOpen, ...this.kept === undefined ? {} : { places: this.kept.places },
      ...readAt.length === 0 ? {} : { checkedAt: Math.max(...readAt) }, ...opened === undefined ? {} : { opened },
      ...this.openedDirectory === undefined ? {} : { openedDirectory: this.openedDirectory },
      ...this.refused === undefined ? {} : { refused: this.refused },
      ...removing === undefined ? {} : { removing }, ...this.writing === undefined ? {} : { writing: this.writing },
      ...this.said === undefined ? {} : { said: this.said },
    }
  }
}
