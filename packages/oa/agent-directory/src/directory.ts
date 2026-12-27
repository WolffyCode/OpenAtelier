/** One local Host maps public Session references to registered provider generations. */
import { RecordedTests } from './recorded-tests.ts'
import { projectContent } from './images.ts'
import { stat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, normalize, sep } from 'node:path'
import type {
  AgentEntry, AgentId, Answer, CatalogQuery, CatalogFrame, Command, CommandsQuery, ConversationFrame, CreateInput, Cursor, Destination,
  EarlierPage, ForkRequest, ForkSnapshot,
  ImageBlock, IndexFrame, IndexQuery, ItemId, PromptBlock, RequestId, Responded, RewindInput, Row, SegmentId,
  ImportableQuery, ImportableSession, ImportInput, SessionEntry, SessionRef, Capability, OperationId, Reconciled, TaskId,
  MessageId, ProfileBook, ProfileRequest, Promotion, QueuedMessage, SendInput, SessionState,
} from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  ProfileDirectory, AgentProvider, AgentReport, CallBatch, Mutation, NativeOrigin, NativeRef, ProviderKey, ProviderRegistry,
  SessionChannel,
} from '@openatelier/agent-contracts/host'
import { applyFrame, type Registration, present } from './bindings.ts'
import { type Binding, type IndexStore, type Snapshot } from './index-store.ts'
import type { Extensions } from './extensions.ts'
import { callProvider, failure, providerFailure, type Report } from './failures.ts'
import { readImage, ShownImages } from './images.ts'
import { Operations, type SendTarget } from './operations.ts'
import { blankReport, type Roster } from './roster.ts'
import { SharedFeed } from './subscriptions.ts'

/** How long a row waits for the Session it leads to. */
const indexedMs = 1_000

function validText(value: string): boolean { return !!value.trim() && !value.includes('\0') }
function valid(value: string): boolean { return validText(value) && value.trim() === value }

/** @returns Whether a block of a prompt carries something. Only text can be empty. */
function hasContent(block: PromptBlock): boolean {
  return block.type !== 'text' || validText(block.text)
}

function check(signal: AbortSignal): void {
  if (signal.aborted) throw failure('cancelled')
}

/** @param agent What the agent offers now.
 * @param input Choices of a new Session.
 * @returns Whether every choice made is among them.
 */
function isOffered(agent: AgentEntry, input: CreateInput): boolean {
  const { supplierId, modelId, strengthId, modeId, personaId, fallbackModelIds = [] } = input
  const chosen = supplierId ?? agent.defaults.supplierId
  const supplier = agent.suppliers.find(entry => entry.id === chosen)
  const model = supplier?.models.find(entry => entry.id === (modelId ?? supplier.defaultModelId))
  const hasSupplier = supplierId === undefined || supplier?.status === 'ready'
  const hasModel = modelId === undefined || model !== undefined
  const hasStrength = strengthId === undefined || !!model?.strengths.some(entry => entry.id === strengthId)
  const hasMode = modeId === undefined || agent.modes.some(entry => entry.id === modeId)
  const personas = supplier?.personas ?? agent.personas
  const hasPersona = personaId === undefined || !!personas?.some(entry => entry.id === personaId)
  const others = new Set(supplier?.models.map(({ id }) => id).filter(id => id !== model?.id))
  const areDistinct = new Set(fallbackModelIds).size === fallbackModelIds.length
  const areFallbacks = agent.inputs.fallbackModels === true && areDistinct && fallbackModelIds.every(id => others.has(id))
  const hasFallbacks = fallbackModelIds.length === 0 || areFallbacks
  return hasSupplier && hasModel && hasStrength && hasMode && hasPersona && hasFallbacks
}

/** @param cwd Directory as the user chose it.
 * @returns Its real path. The agent gets that very directory, wherever a link points by then.
 */
async function realDirectory(cwd: string): Promise<string> {
  try {
    const path = await realpath(cwd)
    if ((await stat(path)).isDirectory()) return path
  } catch (error) {
    throw failure('invalid', error)
  }
  throw failure('invalid')
}

/** @param path Further directory of a Session as the user named it.
 * @returns Its real path. One the home directory is in is refused: the agent would get everything the user has.
 */
async function furtherDirectory(path: string): Promise<string> {
  const directory = await realDirectory(path)
  const isAboveHome = homedir() === directory || homedir().startsWith(directory.endsWith(sep) ? directory : directory + sep)
  if (isAboveHome) throw failure('invalid')
  return directory
}

class AgentView {
  readonly entries = new Map<AgentId, AgentReport>()
  readonly ready = new Set<Registration>()
  readonly feed: SharedFeed<Registration>

  constructor(query: CatalogQuery, timeoutMs: number, report: Report) {
    this.feed = new SharedFeed(timeoutMs, (registration) => {
      for (const id of registration.provider.agentIds) {
        this.entries.set(id, blankReport(query, id))
      }
      this.ready.add(registration)
      this.feed.changes.publish()
    }, async (registration, signal, ready) => {
      const { provider } = registration
      for await (const frame of provider.catalog(query, signal)) {
        if (signal.aborted) break
        ready()
        if (frame.kind === 'remove') {
          if (!provider.agentIds.includes(frame.key)) throw failure('conflict')
          this.entries.delete(frame.key)
        } else {
          const incoming = frame.kind === 'baseline' ? frame.entries : [frame.entry]
          const ids = new Set<AgentId>()
          for (const agent of incoming) {
            if (agent.hostId !== query.hostId || !provider.agentIds.includes(agent.id) || ids.has(agent.id)) throw failure('conflict')
            ids.add(agent.id)
          }
          if (frame.kind === 'baseline') {
            for (const id of provider.agentIds) this.entries.delete(id)
          }
          for (const agent of incoming) this.entries.set(agent.id, agent)
        }
        this.ready.add(registration)
        this.feed.changes.publish()
      }
    }, (registration, error) => {
      if (error) providerFailure(error, registration.provider.key, 'catalog', report, registration.lifetime.signal)
      const isRevoked = registration.lifetime.signal.aborted
      for (const id of registration.provider.agentIds) {
        const agent = this.entries.get(id) ?? blankReport(query, id)
        if (isRevoked) this.entries.delete(id)
        else this.entries.set(id, { ...agent, availability: 'unreachable', capabilities: [] })
      }
      if (isRevoked) this.ready.delete(registration)
      else this.ready.add(registration)
      this.feed.changes.publish()
    })
  }
}

/** State shared by all three Cordis services and both Host-only registration ports. */
export class DirectoryHost implements ProviderRegistry {
  private readonly registrations = new Map<ProviderKey, Registration>()
  private readonly agents = new Map<AgentId, Registration>()
  private readonly catalogs = new Map<string, AgentView>()
  private readonly loaded = new Set<Registration>()
  private readonly offline = new Set<Registration>()
  private readonly sessions: SharedFeed<Registration>
  private readonly lifetime = new AbortController()
  private readonly tests = new RecordedTests()
  private readonly images = new ShownImages()
  private readonly leaveStore: () => void
  readonly operations: Operations

  constructor(private readonly store: IndexStore, private readonly roster: Roster, private readonly timeoutMs: number,
    private readonly report: Report, readonly extensions: Extensions) {
    const unavailable = (registration: Registration, error?: unknown): void => {
      if (error) providerFailure(error, registration.provider.key, 'sessions', this.report, registration.lifetime.signal)
      if (this.registrations.get(registration.provider.key) === registration) {
        this.offline.add(registration)
        this.loaded.add(registration)
      }
      this.sessions.changes.publish()
    }
    this.sessions = new SharedFeed(timeoutMs, unavailable, async (registration, signal, ready) => {
      const { provider } = registration
      this.loaded.delete(registration)
      for await (const frame of provider.sessions(signal)) {
        if (signal.aborted) break
        let skipped = 0
        await this.store.update((state) => {
          if (!signal.aborted) skipped = applyFrame(state, provider, frame)
        })
        // The identifiers are the provider's data, so the diagnostic names only the provider.
        if (skipped > 0) this.report({ provider: provider.key, operation: 'sessions', category: 'unstorable-id' })
        if (frame.kind !== 'upsert') void this.forgetEarlier(provider.key)
        if (this.registrations.get(provider.key) !== registration) break
        ready()
        this.loaded.add(registration)
        this.offline.delete(registration)
        this.sessions.changes.publish()
      }
    }, unavailable)
    this.operations = new Operations(store, () => { this.sessions.changes.publish() }, report,
      row => this.refreshCreation(row), key => this.registrations.get(key), key => this.forgetEarlier(key))
    // Whether the outcome of a message is unknown shows in the list as well.
    this.leaveStore = store.subscribe(() => { this.sessions.changes.publish() })
  }

  /** Conversations kept for a Session that was never made, or is gone before its first message, are the user's words left behind. */
  private async forgetEarlier(provider: ProviderKey): Promise<void> {
    const isWanted = (id: OaSessionId) => {
      const { bindings, creates } = this.store.state
      const isPending = creates.some(row => row.proposedId === id && (row.phase === 'reserved' || row.phase === 'unknown'))
      return isPending || bindings.some(row => row.id === id && !row.removed)
    }
    try {
      await this.extensions.earlier.clean(isWanted)
    } catch {
      // What stays is looked at again with the next change, and the diagnostic must not name the file.
      this.report({ provider, operation: 'forget-earlier', category: 'storage' })
    }
  }

  private async refreshCreation(row: Snapshot['creates'][number]): Promise<void> {
    const source = this.registrations.get(row.provider)
    if (!source || source.provider.instance !== row.instance) return
    const release = this.sessions.retain([source], source.lifetime.signal)
    try {
      if (this.loaded.has(source)) this.sessions.restart(source)
      await this.sessions.changes.until(() => this.loaded.has(source), source.lifetime.signal)
    } finally { release() }
  }

  register(provider: AgentProvider): () => void {
    check(this.lifetime.signal)
    if (!valid(provider.key) || !valid(provider.instance) || !provider.agentIds.length || provider.agentIds.some(id => !valid(id))) {
      throw failure('invalid')
    }
    if (this.registrations.has(provider.key) || new Set(provider.agentIds).size !== provider.agentIds.length
      || provider.agentIds.some(id => this.agents.has(id))) throw failure('conflict')
    const registration = { provider, lifetime: new AbortController() }
    this.registrations.set(provider.key, registration)
    for (const id of provider.agentIds) this.agents.set(id, registration)
    const endService = this.extensions.serve(provider.agentIds, provider.pluginParts ?? [])
    for (const view of this.catalogs.values()) view.feed.attach(registration)
    this.sessions.attach(registration)
    this.sessions.changes.publish()
    return () => {
      if (this.registrations.get(provider.key) !== registration) return
      this.registrations.delete(provider.key)
      this.loaded.delete(registration)
      this.offline.delete(registration)
      for (const id of provider.agentIds) this.agents.delete(id)
      endService()
      registration.lifetime.abort()
      for (const view of this.catalogs.values()) view.feed.detach(registration)
      this.sessions.detach(registration)
    }
  }

  checkQuery(query: CatalogQuery): void {
    if (query.hostId !== this.store.state.hostId) throw failure('not-found')
    if (query.cwd !== undefined && (!isAbsolute(query.cwd) || normalize(query.cwd) !== query.cwd || !valid(query.cwd))) {
      throw failure('invalid')
    }
  }

  private scope(signal: AbortSignal): AbortSignal {
    return AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(this.timeoutMs)])
  }

  private retainCatalog(query: CatalogQuery, signal: AbortSignal) {
    this.checkQuery(query)
    check(signal)
    const key = query.cwd ?? ''
    const view = this.catalogs.get(key) ?? new AgentView(query, this.timeoutMs, this.report)
    this.catalogs.set(key, view)
    const release = view.feed.retain(this.registrations.values(), signal)
    const read = () => this.roster.entries(query, view.entries)
    const close = (): void => {
      release()
      if (!view.feed.active && this.catalogs.get(key) === view) this.catalogs.delete(key)
      signal.removeEventListener('abort', close)
    }
    signal.addEventListener('abort', close, { once: true })
    return { view, read, close }
  }

  /** The user turned an agent on or off, removed one or took one back. */
  standingsChanged(): void {
    for (const view of this.catalogs.values()) view.feed.changes.publish()
    this.sessions.changes.publish()
  }

  /** Discovery of one account never holds up listing or managing the others. */
  async profiles(query: CatalogQuery, request: ProfileRequest, signal: AbortSignal): Promise<ProfileBook> {
    this.checkQuery(query)
    const scope = this.scope(signal)
    const sources = [...this.registrations.values()].filter(({ provider }) => provider.profiles !== undefined)
    const source = sources[0]?.provider
    const library = source?.profiles
    if (!library) throw failure('unsupported')
    if (sources.some(({ provider }) => provider.profiles !== library)) throw failure('conflict')
    const accounts = sources.flatMap(({ provider }) => provider.profileAccounts?.() ?? [])
    const resolve = async (provider: string) => {
      const matches = accounts.filter(account => account.provider === provider)
      const id = matches[0]?.agentId
      if (!id || matches.length !== 1 || !this.roster.serves(id)) throw failure('not-found')
      const entries = await this.listAgents(query, scope, id)
      const agent = entries.find(entry => entry.id === id)
      if (!agent) throw failure('not-found')
      return agent
    }
    const directory: ProfileDirectory = {
      resolve,
      controls: (agentId, supplierId, modelId) => {
        const target = { ...query, cwd: query.cwd ?? homedir(), agentId, supplierId, modelId }
        return this.ask(target, 'options', scope, (provider, lifetime) => provider.options?.(target, lifetime))
      },
    }
    const profiles = await callProvider(source.key, 'profiles', this.report, scope, () => library.access(request, directory, scope))
    return { profiles, accounts }
  }

  async listAgents(query: CatalogQuery, signal: AbortSignal, target?: AgentId): Promise<readonly AgentEntry[]> {
    const scope = AbortSignal.any([signal, this.lifetime.signal])
    const { view, read, close } = this.retainCatalog(query, scope)
    try {
      if (target) {
        await view.feed.changes.until(() => {
          const source = this.agents.get(target)
          const entry = view.entries.get(target)
          return !!source && view.ready.has(source) && entry?.availability !== 'loading'
        }, this.scope(scope))
      } else {
        await view.feed.changes.until(() => [...this.registrations.values()].every(source => view.ready.has(source)), scope)
      }
      check(scope)
      return read()
    } finally { close() }
  }

  async *followAgents(query: CatalogQuery, signal: AbortSignal): AsyncIterable<CatalogFrame> {
    const scope = AbortSignal.any([signal, this.lifetime.signal])
    const { view, read, close } = this.retainCatalog(query, scope)
    try {
      await view.feed.changes.until(() => !this.registrations.size || !!view.ready.size, scope)
      yield* view.feed.changes.follow(read, agent => agent.id, scope)
    } finally { close() }
  }

  async refresh(query: CatalogQuery, signal: AbortSignal): Promise<void> {
    check(signal)
    const results = await Promise.allSettled([...this.registrations.values()].map(({ provider, lifetime }) => {
      const scope = AbortSignal.any([signal, lifetime.signal])
      return callProvider(provider.key, 'refresh', this.report, scope, () => provider.refresh(query, scope))
    }))
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
    }
  }

  async commands(query: CommandsQuery, signal: AbortSignal): Promise<readonly Command[]> {
    const { cwd } = query
    if (cwd === undefined) throw failure('invalid')
    this.checkQuery(query)
    const directory = await realDirectory(cwd)
    const { pluginIds } = await this.extensions.choose(query, () => false)
    return this.ask(query, 'commands', signal, (provider, scope) => provider.commands?.({ ...query, cwd: directory, pluginIds }, scope))
  }

  private registration(row: Binding): Registration | undefined {
    const current = this.registrations.get(row.native.provider)
    if (!this.roster.knows(row.agentId) || !current || this.offline.has(current) || current.provider.instance !== row.native.instance
      || !current.provider.agentIds.includes(row.agentId)) return undefined
    return current
  }

  private visible(query: IndexQuery): SessionEntry[] {
    const text = query.query?.toLowerCase() ?? ''
    const configuring = new Set(this.store.state.creates.filter(row => row.configure && row.phase !== 'ready').map(row => row.proposedId))
    return this.store.state.bindings
      .filter(row => !configuring.has(row.id) && !row.removed && (!query.cwd || row.cwd === query.cwd)
        && (!query.agentId || row.agentId === query.agentId)
        && (query.archived === undefined || query.archived === row.archived)
        && (row.title.toLowerCase().includes(text) || row.cwd.toLowerCase().includes(text)))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
      .map(row => this.present(row))
  }

  private present(row: Binding): SessionEntry {
    const undelivered = this.store.state.sends.find(send => send.id === row.id && send.status === 'unknown')
    const { hostId, creates } = this.store.state
    const origin = creates.find(creation => creation.proposedId === row.id)?.origin
    return present(row, hostId, {
      online: !!this.registration(row),
      problem: this.roster.problem(row.agentId, this.agents.has(row.agentId)),
      actions: row.actions.filter(action => this.roster.allows(row.agentId, action)),
      undelivered: undelivered?.operationId,
      isArchivedAlong: this.isArchivedAlong(row),
      origin: origin && { ref: { hostId, id: origin.id } },
    })
  }

  async listSessions(query: IndexQuery, signal: AbortSignal): Promise<readonly SessionEntry[]> {
    this.checkQuery(query)
    check(signal)
    const scope = AbortSignal.any([signal, this.lifetime.signal])
    const release = this.sessions.retain(this.registrations.values(), scope)
    try {
      await this.sessions.changes.until(() => [...this.registrations.values()].every(source =>
        this.loaded.has(source)), scope)
      return this.visible(query)
    } finally { release() }
  }

  async *followSessions(query: IndexQuery, signal: AbortSignal): AsyncIterable<IndexFrame> {
    this.checkQuery(query)
    check(signal)
    const scope = AbortSignal.any([signal, this.lifetime.signal])
    const release = this.sessions.retain(this.registrations.values(), scope)
    try {
      yield* this.sessions.changes.follow(() => this.visible(query), row => row.ref, scope)
    } finally { release() }
  }

  private route(ref: SessionRef, action?: Capability) {
    this.checkQuery(ref)
    if (this.store.state.creates.some(row => row.proposedId === ref.id && row.configure && row.phase === 'bound')) {
      throw failure('busy', undefined, 'configure')
    }
    const binding = this.store.state.bindings.find(row => row.id === ref.id && !row.removed)
    if (!binding) throw failure('not-found')
    const registration = this.registration(binding)
    if (!registration || !binding.reachable) throw failure('offline')
    if (action && !(binding.actions.includes(action) && this.roster.allows(binding.agentId, action))) throw failure('unsupported')
    return { binding, provider: registration.provider, signal: registration.lifetime.signal }
  }

  private channel(ref: SessionRef, action: Capability) {
    const route = this.route(ref, action)
    if (!route.provider.channel) throw failure('unsupported')
    return { ...route, channel: route.provider.channel }
  }

  /** The model calls of a segment since a mark. An agent that keeps no records of them has none. */
  async *calls(ref: SessionRef, segmentId: SegmentId, mark: string | undefined, signal: AbortSignal): AsyncIterable<CallBatch> {
    this.checkQuery(ref)
    const row = this.store.state.bindings.find(({ id, removed }) => id === ref.id && !removed)
    const segment = row?.segments?.find(({ id }) => id === segmentId)
    if (segment === undefined) throw failure('not-found')
    const { agentId, records, endedAt } = segment
    if (records === undefined || endedAt === undefined) {
      const { binding, provider, signal: lifetime } = this.route(ref)
      yield* provider.calls?.({ kind: 'session', native: binding.native }, mark, AbortSignal.any([signal, lifetime])) ?? []
      return
    }
    const registration = this.agents.get(agentId)
    if (registration === undefined) throw failure('offline')
    const { provider, lifetime } = registration
    yield* provider.calls?.({ kind: 'segment', records, endedAt }, mark, AbortSignal.any([signal, lifetime.signal])) ?? []
  }

  async mutate(ref: SessionRef, command: Mutation, signal: AbortSignal): Promise<void> {
    this.checkQuery(ref)
    if (command.kind === 'rename' && !validText(command.title)) throw failure('invalid')
    await this.operations.admit(signal, async () => {
      // Its agent has no part in whose Session it is, so it may be detached whatever else can be done with it.
      const { kind } = command
      const route = this.route(ref, kind === 'detach' ? undefined : kind)
      const alongside = kind === 'unarchive' ? this.archivedWith(route.binding) : []
      // Only the one above it was put away by the user, so on its own it is back.
      if (kind === 'detach' && this.isArchivedAlong(route.binding)) alongside.push(route.binding, ...this.archivedWith(route.binding))
      await callProvider(route.provider.key, kind, this.report, route.signal, () =>
        route.provider.mutate(route.binding.native, command, route.signal))
      if (kind === 'detach') await this.detached(ref)
      await Promise.all(alongside.map(({ id }) => this.unarchiveAlongside({ hostId: ref.hostId, id })))
    })
  }

  /** Whether the daemon put it away because the Session it is under was. */
  private isArchivedAlong({ parent, archived, archivedAt }: Binding): boolean {
    if (!parent || !archived || archivedAt === undefined) return false
    return this.store.state.bindings.some(row => row.id === parent.id && row.archived && row.archivedAt === archivedAt)
  }

  /** The daemon puts away what is under a Session along with it, and brings back that one alone. */
  private archivedWith({ id, archivedAt }: Binding): Binding[] {
    const under = this.store.state.bindings.filter(row =>
      row.parent?.id === id && !row.removed && row.archived && row.archivedAt === archivedAt)
    return under.flatMap(row => [row, ...this.archivedWith(row)])
  }

  private async unarchiveAlongside(ref: SessionRef): Promise<void> {
    const { binding, provider, signal } = this.route(ref, 'unarchive')
    await callProvider(provider.key, 'unarchive', this.report, signal, () => provider.mutate(binding.native, { kind: 'unarchive' }, signal))
  }

  /** Waits for the daemon to tell that a Session stands on its own. Until then the index has it under its parent. */
  private async detached({ id }: SessionRef): Promise<void> {
    const scope = this.scope(this.lifetime.signal)
    const release = this.sessions.retain(this.registrations.values(), scope)
    try {
      await this.sessions.changes.until(() => this.store.state.bindings.every(row => row.id !== id || row.parent === undefined), scope)
    } finally { release() }
  }

  async create(input: CreateInput, signal: AbortSignal): Promise<SessionRef> {
    this.checkQuery(input)
    if (!valid(input.operationId)) throw failure('invalid')
    return this.operations.admit(signal, () => this.operations.create(input, async () => {
      const registration = this.agents.get(input.agentId)
      if (!registration || !this.roster.offers(input.agentId)) throw failure('not-found')
      const query = { hostId: input.hostId, cwd: input.cwd }
      const entries = await this.listAgents(query, registration.lifetime.signal, input.agentId)
      const agent = entries.find(entry => entry.id === input.agentId)
      if (agent?.availability === 'not-installed') throw failure('not-installed')
      if (agent?.availability !== 'ready') throw failure('offline')
      if (!agent.capabilities.includes('create')) throw failure('unsupported')
      if (!isOffered(agent, input)) throw failure('invalid')
      const origin = this.originOf(input, agent)
      const cwd = await realDirectory(input.cwd)
      const directories = await Promise.all((input.directories ?? []).map(furtherDirectory))
      const carried = await this.extensions.choose(input, type => agent.inputs.mcp[type] === true)
      const resources = { carried, ...origin ? { origin } : {} }
      return { provider: registration.provider, signal: registration.lifetime.signal, cwd, directories, resources }
    }))
  }

  /** The conversation a new Session continues. Its agent must be able to, and the earlier Session must be readable. */
  private originOf({ origin, agentId }: CreateInput, agent: AgentEntry): NativeOrigin | undefined {
    if (!origin) return undefined
    const { binding } = this.route(origin.ref)
    const isOwn = binding.agentId === agentId
    if (isOwn ? !binding.actions.includes('fork') : !agent.capabilities.includes('carry-in')) throw failure('unsupported')
    return { kind: 'session', native: binding.native, ...origin.snapshot === undefined ? {} : { snapshot: origin.snapshot } }
  }

  /** @param query Directory and agent, or every agent that has such Sessions.
   * @param signal Caller cancellation.
   * @returns Sessions made elsewhere, the latest first. With several agents one that does not answer is left out.
   */
  async importable(query: ImportableQuery, signal: AbortSignal): Promise<readonly ImportableSession[]> {
    const { agentId } = query
    const listed = (id: AgentId) => this.ask({ ...query, agentId: id }, 'importable', signal, (provider, scope) => (
      provider.importable?.({ ...query, agentId: id }, scope)
    ))
    if (agentId !== undefined) return listed(agentId)
    const able = [...this.agents].filter(([id, { provider }]) => provider.importable && this.roster.offers(id)).map(([id]) => id)
    // A failed one is reported where it is asked.
    const found = await Promise.allSettled(able.map(listed))
    check(signal)
    return found.flatMap(result => (result.status === 'fulfilled' ? result.value : [])).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** Takes over a Session made elsewhere. It goes on in its own directory. */
  async import(input: ImportInput, signal: AbortSignal): Promise<SessionRef> {
    this.checkQuery(input)
    if (!valid(input.operationId)) throw failure('invalid')
    return this.operations.admit(signal, () => this.operations.create(input, async () => {
      const { hostId, agentId, key } = input
      const registration = this.agents.get(agentId)
      if (!registration || !this.roster.offers(agentId)) throw failure('not-found')
      const { signal: lifetime } = registration.lifetime
      const { supplierId } = input
      const listed = await this.importable({ hostId, agentId }, lifetime)
      const session = listed.find(candidate => candidate.key === key && candidate.supplierId === supplierId)
      if (!session) throw failure('not-found')
      const cwd = await realDirectory(session.cwd)
      const carried = { pluginIds: [], mcpServerIds: [] }
      const origin = { kind: 'import', key } as const
      return { provider: registration.provider, signal: lifetime, cwd, directories: [], resources: { carried, origin } }
    }))
  }

  async addDirectory(ref: SessionRef, path: string, signal: AbortSignal): Promise<void> {
    this.route(ref, 'add-directory')
    const directory = await furtherDirectory(path)
    await this.act(ref, 'add-directory', signal, (channel, native, scope) => channel.addDirectory?.(native, directory, scope))
  }

  async send(ref: SessionRef, input: SendInput, signal: AbortSignal) {
    this.checkQuery(ref)
    if (!valid(input.operationId) || !input.prompt.length || !input.prompt.every(hasContent)) throw failure('invalid')
    // It never cuts into a turn.
    if (input.to && input.whenBusy !== undefined && input.whenBusy !== 'queue') throw failure('invalid')
    return this.operations.admit(signal, () => this.operations.send(ref, input, () => this.target(ref, input.to)))
  }

  /** Where a message goes: to the agent the Session is with, or to the one it is to go on with.
   * @throws `unsupported` when the Session or that agent cannot do so now.
   */
  private target(ref: SessionRef, to: Destination | undefined): SendTarget {
    if (to === undefined) {
      const { binding, provider, channel, signal } = this.channel(ref, 'send')
      return {
        binding, provider, signal,
        deliver: async (input, id) => ({ receipt: await channel.send(binding.native, input, id, signal) }),
      }
    }
    const { binding } = this.route(ref, 'move')
    const registration = this.agents.get(to.agentId)
    const channel = registration?.provider.channel
    const moveHere = channel?.moveHere?.bind(channel)
    const isSameDaemon = registration?.provider.instance === binding.native.instance
    if (!registration || !moveHere || !isSameDaemon || !this.roster.offers(to.agentId)) throw failure('unsupported')
    const { provider, lifetime: { signal } } = registration
    return {
      binding, provider, signal,
      deliver: (input, id) => moveHere(binding.native, input, { from: binding.agentId, to }, id, signal),
    }
  }

  /** What the provider of a conversation tells. When it goes on with another agent, that one's provider tells of it anew. */
  private async *wherever(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    const providerNow = () => this.store.state.bindings.find(row => row.id === ref.id)?.native.provider
    const end = new AbortController()
    // A message that waited moves it with nobody asking for that now: only the news of its Session tells.
    const release = this.sessions.retain(this.registrations.values(), AbortSignal.any([signal, end.signal, this.lifetime.signal]))
    let position = from
    let left: AbortController
    try {
      do {
        const provider = providerNow()
        const here = left = new AbortController()
        const leave = this.store.subscribe(() => { if (providerNow() !== provider) here.abort() })
        try {
          const cursor = position
          yield* this.read(ref, 'follow', AbortSignal.any([signal, here.signal]), (channel, native, scope) => channel.follow(native, cursor, scope))
        } finally { leave() }
        position = undefined
      } while (left.signal.aborted && !signal.aborted)
    } finally {
      release()
      end.abort()
    }
  }

  /** What the provider tells, with the Sessions of other agents in place of the provider's ids of them. */
  async *follow(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    for await (const frame of this.wherever(ref, from, signal)) {
      this.images.frame(ref.id, frame)
      const isBaseline = frame.kind === 'baseline'
      const told = frame.kind === 'upsert' ? [frame.row] : []
      const rows = isBaseline ? frame.page.rows : told
      this.tests.observe(ref.id, rows, isBaseline)
      for (const row of rows) await this.confirm(ref, row)
      switch (frame.kind) {
        case 'baseline': {
          const { page } = frame
          const annotated = rows.map(row => this.withSessions(ref, row))
          yield { ...frame, page: { ...page, rows: annotated, state: this.withSenders(ref, page.state) } }
          break
        }
        case 'upsert':
          await this.indexed(ref, frame.row, signal)
          yield { ...frame, row: this.withSessions(ref, frame.row) }
          break
        case 'state':
          yield { ...frame, state: this.withSenders(ref, frame.state) }
          break
        default:
          yield frame
      }
    }
  }

  /** Take a waiting message back. The agent's daemon alone knows whether it still waits.
   * @param ref Session it waits for.
   * @param messageId The message.
   * @param signal Ends the caller's wait, not an accepted write.
   * @returns It, with the content of its images.
   */
  async withdraw(ref: SessionRef, messageId: MessageId, signal: AbortSignal): Promise<QueuedMessage> {
    const message = await this.act(ref, 'queue', signal, (channel, native, scope) => channel.withdraw?.(native, messageId, scope))
    const prompt = await Promise.all(message.prompt.map(block => this.withContent(block)))
    return this.withSender(ref, { ...message, prompt })
  }

  async promote(ref: SessionRef, messageId: MessageId, how: Promotion, signal: AbortSignal): Promise<readonly MessageId[]> {
    return this.act(ref, 'queue', signal, (channel, native, scope) => channel.promote?.(native, messageId, how, scope))
  }

  private async withContent(block: PromptBlock): Promise<PromptBlock> {
    if (block.type !== 'resource_link' || block.mimeType?.startsWith('image/') !== true) return block
    try {
      return await readImage(block.uri, this.lifetime.signal)
    } catch (_unreadable) {
      // The message has left the queue, so the rest of it is given back all the same, and its link says which image it was.
      return block
    }
  }

  private withSender(ref: SessionRef, message: QueuedMessage): QueuedMessage {
    if (message.from?.kind !== 'agent') return message
    const { sender, ...from } = message.from
    const session = this.neighbour(ref, sender)
    return { ...message, from: { ...from, ...session === undefined ? {} : { session } } }
  }

  private withSenders(ref: SessionRef, state: SessionState): SessionState {
    return state.queue === undefined ? state : { ...state, queue: state.queue.map(message => this.withSender(ref, message)) }
  }

  async *followTask(ref: SessionRef, taskId: TaskId, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    for await (const frame of this.read(ref, 'follow-task', signal, (channel, native, scope) => channel.followTask?.(native, taskId, from, scope))) {
      this.images.frame(ref.id, frame)
      yield frame
    }
  }

  async fork(ref: SessionRef, request: ForkRequest, signal: AbortSignal): Promise<ForkSnapshot> {
    return this.act(ref, 'fork', signal, (channel, native, scope) => channel.fork?.(native, request, scope))
  }

  async earlier(ref: SessionRef, before: ItemId, signal: AbortSignal): Promise<EarlierPage> {
    const page = await this.act(ref, 'earlier', signal, (channel, native, scope) => channel.earlier?.(native, before, scope))
    this.images.rows(ref.id, page.rows)
    this.tests.observe(ref.id,page.rows)
    return { ...page, rows: page.rows.map(row => this.withSessions(ref, row)) }
  }

  /** The Session of an agent, by the daemon's id, on the daemon of another one. */
  private neighbour({ hostId, id }: SessionRef, nativeId: string | undefined): SessionRef | undefined {
    const { bindings } = this.store.state
    const instance = bindings.find(binding => binding.id === id)?.native.instance
    const found = bindings.find(({ native, removed }) => !removed && native.instance === instance && native.id === nativeId)
    return found && { hostId, id: found.id }
  }

  /** A row names other agents by the daemon's ids, and the reader knows Sessions only. */
  private withSessions(ref: SessionRef, row: Row): Row {
    const { item } = row
    if (item.kind !== 'update') return row
    if (item.update.sessionUpdate === 'agent_notice') {
      const { sender, ...update } = item.update
      const from = this.neighbour(ref, sender)
      return { ...row, item: { ...item, update: { ...update, ...from === undefined ? {} : { from } } } }
    }
    if (!('openedAgent' in item.update)) return row
    const { openedAgent, ...update } = item.update
    const opened = this.neighbour(ref, openedAgent)
    return { ...row, item: { ...item, update: { ...update, ...opened === undefined ? {} : { opened } } } }
  }

  /** An agent that was opened just now may be told of in the conversation before it is in the index. */
  private async indexed(ref: SessionRef, { item }: Row, signal: AbortSignal): Promise<void> {
    const openedAgent = item.kind === 'update' && 'openedAgent' in item.update ? item.update.openedAgent : undefined
    if (openedAgent === undefined) return
    const scope = AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(indexedMs)])
    const release = this.sessions.retain(this.registrations.values(), scope)
    try {
      await this.sessions.changes.until(() => this.neighbour(ref, openedAgent) !== undefined, scope)
    } catch (_notToldInTime) {
      // The row then leads nowhere until it is read again.
    } finally { release() }
  }

  /** A stream about one Session, ended by the reader or by the provider's registration.
   * @param ref Session to read.
   * @param action Capability the Session must report.
   * @param signal Ends the stream.
   * @param open Starts the provider's stream, or gives nothing when it has none.
   * @yields What the provider sends.
   */
  async *read<T>(ref: SessionRef, action: Capability, signal: AbortSignal,
    open: (channel: SessionChannel, native: NativeRef, scope: AbortSignal) => AsyncIterable<T> | undefined): AsyncIterable<T> {
    check(signal)
    const route = this.channel(ref, action)
    const scope = AbortSignal.any([signal, route.signal])
    try {
      const frames = open(route.channel, route.binding.native, scope)
      if (!frames) throw failure('unsupported')
      for await (const frame of frames) {
        if (scope.aborted) break
        yield frame
      }
    } catch (error) {
      if (!scope.aborted) throw providerFailure(error, route.provider.key, action, this.report, scope)
    }
    if (route.signal.aborted && !signal.aborted) throw failure('offline')
  }

  private async confirm(ref: SessionRef, row: Row): Promise<void> {
    const { item } = row
    if (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk') {
      await this.operations.confirm(ref.id, item.update.messageId, 'accepted')
    }
  }

  async respond(ref: SessionRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<Responded> {
    if (!valid(requestId)) throw failure('invalid')
    return this.operations.admit(signal, async () => {
      const route = this.channel(ref, 'respond')
      return callProvider(route.provider.key, 'respond', this.report, route.signal, () =>
        route.channel.respond(route.binding.native, requestId, answer, route.signal))
    })
  }

  async reconcile(ref: SessionRef, operationId: OperationId, signal: AbortSignal): Promise<Reconciled> {
    this.checkQuery(ref)
    // Another window may ask while the message is on its way: the agent does not have it then, and would be believed.
    return this.operations.admit(signal, () => this.operations.serialize(ref.id, async () => {
      const send = this.operations.sent(ref.id, operationId)
      if (!send) throw failure('not-found')
      if (send.status !== 'unknown') return send.status === 'accepted' ? 'accepted' : 'not-delivered'
      const outcome = await this.act(ref, 'reconcile', signal, (channel, native, scope) => channel.reconcile?.(native, send.messageId, scope))
      if (outcome === 'accepted') await this.operations.confirm(ref.id, send.messageId, 'accepted')
      if (outcome === 'not-delivered') await this.operations.forget(ref.id, send.messageId)
      this.sessions.changes.publish()
      return outcome
    }))
  }

  async cancel(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.act(ref, 'cancel', signal, (channel, native, scope) => channel.cancel(native, scope))
  }

  /** One action on an open Session. The Session must offer it, and the provider must have the method behind it.
   * @param ref Session to act on.
   * @param action Capability the Session must report.
   * @param signal Ends the caller's wait, not an accepted write.
   * @param call Starts the provider's method, or gives nothing when it has none.
   * @returns What the provider answered.
   */
  async act<T>(ref: SessionRef, action: Capability, signal: AbortSignal,
    call: (channel: SessionChannel, native: NativeRef, scope: AbortSignal) => Promise<T> | undefined): Promise<T> {
    return this.operations.admit(signal, async () => {
      const route = this.channel(ref, action)
      return callProvider(route.provider.key, action, this.report, route.signal, () =>
        call(route.channel, route.binding.native, route.signal) ?? Promise.reject(failure('unsupported')))
    })
  }

  async rewind(ref: SessionRef, input: RewindInput, signal: AbortSignal): Promise<void> {
    if (input.scope === 'both') this.channel(ref, 'rewind-files')
    const action = input.scope === 'files' ? 'rewind-files' : 'rewind-conversation'
    await this.act(ref, action, signal, (channel, native, scope) => channel.rewind?.(native, input, scope))
  }

  async replayTests(ref: SessionRef, callId: string, execute: boolean, signal: AbortSignal) {
    const { binding, signal: provider } = this.channel(ref, 'follow')
    return this.tests.replay(binding,callId,execute,AbortSignal.any([provider,signal,this.lifetime.signal]))
  }

  /** Reading needs no provider, so the images of a Session whose agent is away still show.
   * @param ref Session the image belongs to.
   * @param uri Its `file:` address.
   * @param signal Caller cancellation.
   * @returns Its content.
   */
  async projectContent(ref: SessionRef, path: string, part: 'image' | 'report' | number, signal: AbortSignal) {
    const { binding } = this.route(ref)
    return projectContent(binding.cwd, path, part, signal)
  }

  async image(ref: SessionRef, uri: string, signal: AbortSignal): Promise<ImageBlock> {
    this.checkQuery(ref)
    if (!this.images.has(ref.id, uri)) throw failure('not-found')
    return readImage(uri, AbortSignal.any([signal, this.lifetime.signal]))
  }

  /** A read of one agent's own lists. A provider without the method has nothing to offer.
   * @param query Host, directory and agent asked about.
   * @param operation Name for the Host's diagnostics.
   * @param signal Caller cancellation.
   * @param call Starts the provider's method, or gives nothing when it has none.
   * @returns What the provider answered.
   */
  async ask<T>(query: CatalogQuery & { readonly agentId: AgentId }, operation: string, signal: AbortSignal,
    call: (provider: AgentProvider, scope: AbortSignal) => Promise<T> | undefined): Promise<T> {
    this.checkQuery(query)
    check(signal)
    const registration = this.agents.get(query.agentId)
    if (!registration || !this.roster.serves(query.agentId)) throw failure('not-found')
    const scope = AbortSignal.any([this.scope(signal), registration.lifetime.signal])
    return callProvider(registration.provider.key, operation, this.report, scope, () =>
      call(registration.provider, scope) ?? Promise.reject(failure('unsupported')))
  }

  async close(): Promise<void> {
    this.leaveStore()
    this.lifetime.abort()
    await this.operations.stop()
    for (const { lifetime } of this.registrations.values()) lifetime.abort()
    await this.store.close()
  }
}
