/** One local Host maps public Session references to registered provider generations. */
import { randomUUID } from 'node:crypto'
import { stat, realpath } from 'node:fs/promises'
import { isAbsolute, normalize } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AgentEntry, AgentId, Answer, CatalogQuery, CatalogFrame, Command, CommandsQuery, ConversationFrame, CreateInput, Cursor,
  DirectoryTrust, EarlierPage, ImageBlock, IndexFrame, IndexQuery, ItemId, PromptBlock, RequestId, Responded, RewindInput, Row,
  ImportableQuery, ImportableSession, ImportInput, SessionEntry, SessionRef, Capability, OperationId, Reconciled, ShownTrust, TaskId,
  TrustInput, TrustQuery, QueueChange, SendReceipt, SessionState,
} from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  AgentProvider, AgentReport, DirectoryReport, EmbeddedClaim, Mutation, NativeOrigin, NativeRef, ProviderKey, ProviderRegistry,
  SessionChannel,
} from '@openatelier/agent-contracts/host'
import { applyFrame, type Registration, present } from './bindings.ts'
import { type Binding, type IndexStore, type Snapshot } from './index-store.ts'
import type { Extensions } from './extensions.ts'
import { callProvider, failure, providerFailure, type Report } from './failures.ts'
import { readImage, ShownImages } from './images.ts'
import { Queues } from './queue.ts'
import { Operations, type Outgoing } from './operations.ts'
import { blankReport, type Roster } from './roster.ts'
import { SharedFeed } from './subscriptions.ts'
import { holdsHome, Trust } from './trust.ts'

/** Answers about directories kept for the user to decide on. */
const keptAnswers = 100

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
 * @returns Its real path, so a link cannot lend a trusted name to another directory.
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

class AgentView {
  readonly entries = new Map<AgentId, AgentReport>()
  readonly ready = new Set<Registration>()
  readonly feed: SharedFeed<Registration>

  constructor(query: CatalogQuery, timeoutMs: number, report: Report) {
    this.feed = new SharedFeed(timeoutMs, (registration) => {
      for (const id of registration.provider.agentIds) {
        this.entries.set(id, { ...blankReport(query, id), login: 'checking' })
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
export class DirectoryHost implements ProviderRegistry, EmbeddedClaim {
  private readonly registrations = new Map<ProviderKey, Registration>()
  private readonly agents = new Map<AgentId, Registration>()
  private readonly catalogs = new Map<string, AgentView>()
  private readonly loaded = new Set<Registration>()
  private readonly offline = new Set<Registration>()
  private readonly sessions: SharedFeed<Registration>
  private readonly lifetime = new AbortController()
  private readonly images = new ShownImages()
  private readonly trusts: Trust
  private readonly queues: Queues
  /** The answers about directories the user may still decide on, by their id. */
  private readonly answers = new Map<string, { readonly directory: string; readonly shown: ShownTrust }>()
  readonly operations: Operations

  constructor(private readonly store: IndexStore, private readonly roster: Roster, private readonly timeoutMs: number,
    private readonly report: Report, readonly extensions: Extensions) {
    this.trusts = new Trust(store)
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
        if (this.offline.delete(registration)) this.queues.refresh()
        this.sessions.changes.publish()
      }
    }, unavailable)
    this.operations = new Operations(store, () => { this.sessions.changes.publish() }, report,
      row => this.refreshCreation(row), key => this.registrations.get(key), key => this.forgetEarlier(key))
    this.queues = new Queues(store, this.operations, {
      watch: (ref, signal) => this.read(ref, 'follow', signal, (channel, native, scope) => channel.follow(native, undefined, scope)),
      ready: id => this.store.state.bindings.some(row => row.id === id && row.reachable && !row.removed && !!this.registration(row)),
      select: ref => this.channel(ref, 'send'), retryMs: timeoutMs,
    })
    // Whether a message is on its way or its outcome unknown shows in the list as well.
    this.queues.subscribe(() => { this.sessions.changes.publish() })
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
    this.queues.refresh()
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
      this.queues.refresh()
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
    const read = () => this.roster.entries(query, view.entries, this.embeddedAgents())
    const close = (): void => {
      release()
      if (!view.feed.active && this.catalogs.get(key) === view) this.catalogs.delete(key)
      signal.removeEventListener('abort', close)
    }
    signal.addEventListener('abort', close, { once: true })
    return { view, read, close }
  }

  private embeddedAgents(): ReadonlySet<AgentId> {
    const providers = [...this.registrations.values()].map(({ provider }) => provider)
    return new Set(providers.filter(({ presentation }) => presentation === 'embedded').flatMap(({ agentIds }) => agentIds))
  }

  async listAgents(query: CatalogQuery, signal: AbortSignal, target?: AgentId): Promise<readonly AgentEntry[]> {
    const scope = AbortSignal.any([signal, this.lifetime.signal])
    const { view, read, close } = this.retainCatalog(query, scope)
    try {
      if (target) {
        await view.feed.changes.until(() => {
          const source = this.agents.get(target)
          const entry = view.entries.get(target)
          return !!source && view.ready.has(source) && entry?.availability !== 'loading' && entry?.login !== 'checking'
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

  /** An agent that runs nothing a directory brings needs no trust there. */
  async trust(query: TrustQuery, signal: AbortSignal): Promise<DirectoryTrust> {
    this.checkQuery(query)
    const { agentId } = query
    if (!this.needsTrust(agentId)) {
      return { trusted: true, runs: [], plugins: [], widens: [], unreadable: [], shown: { agentId, layers: [], id: '' } }
    }
    const directory = await realDirectory(query.cwd)
    const report = await this.inspect(query, directory, signal)
    const { runs, plugins, widens, unreadable, layers } = report
    const shown = { agentId, layers, id: randomUUID() }
    this.answers.set(shown.id, { directory, shown })
    // Only the newest are kept: an answer is mostly used at once, and an older one can be asked again.
    for (const id of [...this.answers.keys()].slice(0, -keptAnswers)) this.answers.delete(id)
    return { trusted: this.trusts.covers(agentId, directory, report), runs, plugins, widens, unreadable, shown }
  }

  /** One that is not registered is refused when it is asked. */
  private needsTrust(agentId: AgentId): boolean {
    const registration = this.agents.get(agentId)
    return !registration || registration.provider.inspectDirectory !== undefined
  }

  private inspect(query: TrustQuery, directory: string, signal: AbortSignal): Promise<DirectoryReport> {
    return this.ask(query, 'trust', signal, (provider, scope) => provider.inspectDirectory?.(directory, query.supplierId, scope))
  }

  /** Listing commands starts the agent, which then runs what the directory brings. */
  async commands(query: CommandsQuery, signal: AbortSignal): Promise<readonly Command[]> {
    const { cwd } = query
    if (cwd === undefined) throw failure('invalid')
    const directory = await this.trusted({ ...query, cwd }, signal)
    const { pluginIds } = await this.extensions.choose(query, () => false)
    return this.ask(query, 'commands', signal, (provider, scope) => provider.commands?.({ ...query, cwd: directory, pluginIds }, scope))
  }

  /** The only way to a directory an agent is started in. The agent gets the very directory the trust was checked for,
   * wherever a link points by then.
   * @param query The agent and the directory as the user named it.
   * @param signal Caller cancellation.
   * @returns Its real path.
   * @throws When the user has not trusted it.
   */
  private async trusted(query: TrustQuery, signal: AbortSignal): Promise<string> {
    const cwd = await realDirectory(query.cwd)
    this.checkQuery(query)
    if (!this.needsTrust(query.agentId)) return cwd
    const report = await this.inspect(query, cwd, signal)
    if (!this.trusts.covers(query.agentId, cwd, report)) throw failure('untrusted')
    return cwd
  }

  async trustDirectory({ hostId, cwd, shown }: TrustInput, signal: AbortSignal): Promise<void> {
    const { agentId } = shown
    const query = { hostId, cwd, agentId }
    this.checkQuery(query)
    await this.operations.admit(signal, async () => {
      const directory = await realDirectory(cwd)
      // Such an agent was never asked about, so there is no decision of the user's to keep.
      if (!this.needsTrust(agentId)) {
        return
      }
      const answer = this.answers.get(shown.id)
      this.answers.delete(shown.id)
      const isAnswer = answer?.directory === directory && answer.shown.agentId === agentId
      const now = (await this.inspect(query, directory, this.lifetime.signal)).layers
      // The user decided on that answer, without knowing of what came up since.
      if (!isAnswer || now.some(layer => !answer.shown.layers.includes(layer))) throw failure('stale')
      await this.trusts.add(directory, { agentId, layers: now })
    })
  }

  private registration(row: Binding): Registration | undefined {
    const current = this.registrations.get(row.native.provider)
    if (!this.roster.offers(row.agentId) || !current || this.offline.has(current) || current.provider.instance !== row.native.instance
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
    const undelivered = this.store.state.sends.find(send => (
      send.id === row.id && send.status === 'unknown' && !this.queues.isSending(row.id, send.messageId)
    ))
    const { hostId, creates } = this.store.state
    const origin = creates.find(creation => creation.proposedId === row.id)?.origin
    return present(row, hostId, {
      online: !!this.registration(row),
      problem: this.roster.problem(row.agentId, this.agents.has(row.agentId)),
      undelivered: undelivered?.operationId,
      origin: origin && { ref: { hostId, id: origin.id }, ...origin.until === undefined ? {} : { until: origin.until } },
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
    if (action && !binding.actions.includes(action)) throw failure('unsupported')
    return { binding, provider: registration.provider, signal: registration.lifetime.signal }
  }

  private channel(ref: SessionRef, action: Capability) {
    if (action === 'send') this.checkOpen(ref)
    const route = this.route(ref, action)
    if (!route.provider.channel || route.provider.presentation === 'embedded') throw failure('unsupported')
    return { ...route, channel: route.provider.channel }
  }

  async resolve(ref: SessionRef, signal: AbortSignal) {
    this.checkQuery(ref)
    check(signal)
    if (this.store.state.creates.some(row => row.proposedId === ref.id && row.phase === 'reserved')) {
      await this.sessions.changes.until(() => !this.store.state.creates.some(row =>
        row.proposedId === ref.id && row.phase === 'reserved'), this.scope(signal))
    }
    const { provider } = this.route(ref)
    return provider.presentation === 'embedded' ? 'mine' as const : 'not-mine' as const
  }

  /** @param id Proposed Session id presented during MCP initialization.
   * @returns Whether the directory has admitted this creation and its ancestors are still active.
   */
  opening(id: string): boolean {
    const creation = this.store.state.creates.find(row => row.proposedId === id)
    if (!creation || (creation.phase !== 'reserved' && creation.phase !== 'bound')) return false
    if (creation.parent) this.checkOpen(creation.parent)
    return true
  }

  private readonly changing = new Set<OaSessionId>()

  private checkOpen(ref: SessionRef): void {
    this.checkQuery(ref)
    let row = this.store.state.bindings.find(entry => entry.id === ref.id)
    while (row) {
      if (row.removed) throw failure('not-found')
      if (row.archived) throw failure('unsupported')
      if (this.changing.has(row.id)) throw failure('busy')
      const parent = row.parent
      if (!parent) return
      row = this.store.state.bindings.find(entry => entry.id === parent.id)
    }
    throw failure('not-found')
  }

  private descendants(id: OaSessionId): Binding[] {
    const family = new Set([id])
    const children: Binding[] = []
    for (const parent of family) {
      for (const row of this.store.state.bindings) {
        if (row.parent?.id !== parent) continue
        family.add(row.id)
        if (!row.removed) children.push(row)
      }
    }
    return children
  }

  private async changeTree(ref: SessionRef, kind: 'archive' | 'unarchive' | 'detach'): Promise<void> {
    const { id, hostId } = ref
    const scope = this.scope(this.lifetime.signal)
    const release = this.sessions.retain(this.registrations.values(), scope)
    try {
      await this.sessions.changes.until(() => [...this.registrations.values()].every(source => this.loaded.has(source)), scope)
      const root = this.store.state.bindings.find(row => row.id === id && !row.removed)
      if (!root) throw failure('not-found')
      if (kind === 'detach' && !root.parent) throw failure('invalid')
      if (kind !== 'detach') this.route(ref, kind)
      const affected = kind === 'detach' ? [root] : this.descendants(id).reverse()
      const busy = (row: Binding) => row.status === 'running' || row.status === 'needs-input'
      for (const row of affected) {
        if (kind === 'unarchive' || !busy(row)) continue
        await this.cancel({ hostId, id: row.id }, scope)
        await this.sessions.changes.until(() => this.store.state.bindings.some(entry =>
          entry.id === row.id && !busy(entry)), scope)
      }
      if (kind === 'detach') {
        await this.store.update((state) => {
          const child = state.bindings.find(row => row.id === id)
          const creation = state.creates.find(row => row.proposedId === id)
          if (!child?.parent || !creation || busy(child)) throw failure('stale')
          delete child.parent
          delete creation.parent
        })
        return
      }
      const route = this.route(ref, kind)
      await callProvider(route.provider.key, kind, this.report, route.signal, () =>
        route.provider.mutate(route.binding.native, { kind }, route.signal))
      await this.sessions.changes.until(() => this.store.state.bindings.some(row => row.id === id && row.archived === (kind === 'archive')), scope)
    } finally {
      release()
    }
  }

  private async editTree(ref: SessionRef, kind: 'archive' | 'unarchive' | 'detach'): Promise<void> {
    const ids = [ref.id, ...this.descendants(ref.id).map(row => row.id)]
    if (ids.some(id => this.changing.has(id))) throw failure('busy')
    for (const id of ids) this.changing.add(id)
    try {
      await this.changeTree(ref, kind)
    } finally {
      for (const id of ids) this.changing.delete(id)
      this.queues.refresh()
    }
  }

  async mutate(ref: SessionRef, command: Mutation, signal: AbortSignal): Promise<void> {
    this.checkQuery(ref)
    if (command.kind === 'unarchive') {
      const parent = this.store.state.bindings.find(row => row.id === ref.id)?.parent
      if (parent) this.checkOpen(parent)
    }
    if (command.kind === 'detach' || ((command.kind === 'archive' || command.kind === 'unarchive') && this.descendants(ref.id).length > 0)) {
      const { kind } = command
      return this.operations.admit(signal, () => this.editTree(ref, kind))
    }
    if (command.kind === 'rename' && !validText(command.title)) throw failure('invalid')
    await this.operations.admit(signal, async () => {
      const route = this.route(ref, command.kind)
      await callProvider(route.provider.key, command.kind, this.report, route.signal, () =>
        route.provider.mutate(route.binding.native, command, route.signal))
    })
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
      if (!agent || agent.availability !== 'ready') throw failure('offline')
      if (!agent.capabilities.includes('create')) throw failure('unsupported')
      if (!isOffered(agent, input)) throw failure('invalid')
      if (input.parent) {
        this.checkOpen(input.parent)
        if (registration.provider.presentation === 'embedded' || this.route(input.parent).provider.presentation === 'embedded') {
          throw failure('unsupported')
        }
      }
      const origin = this.originOf(input, agent)
      const { agentId, supplierId = agent.defaults.supplierId } = input
      const subject = { ...query, agentId, ...supplierId === undefined ? {} : { supplierId } }
      const cwd = await this.trusted(subject, registration.lifetime.signal)
      const directories = await Promise.all((input.directories ?? []).map(path => (
        this.further({ ...subject, cwd: path }, registration.lifetime.signal)
      )))
      const carried = await this.extensions.choose(input, type => agent.inputs.mcp[type] === true)
      const resources = { carried, ...origin ? { origin } : {} }
      return { provider: registration.provider, signal: registration.lifetime.signal, cwd, directories, resources }
    }))
  }

  /** The conversation a new Session continues. Its agent must be able to, and the earlier Session must be readable. */
  private originOf({ origin, agentId }: CreateInput, agent: AgentEntry): NativeOrigin | undefined {
    if (!origin) return undefined
    const { binding, provider } = this.route(origin.ref)
    if (provider.presentation === 'embedded') throw failure('unsupported')
    const isOwn = binding.agentId === agentId
    if (isOwn ? !binding.actions.includes('fork') : !agent.capabilities.includes('carry-in')) throw failure('unsupported')
    return { kind: 'session', native: binding.native, ...origin.until === undefined ? {} : { until: origin.until } }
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

  /** Takes over a Session made elsewhere. It goes on in its own directory, which needs the user's trust like any other. */
  async import(input: ImportInput, signal: AbortSignal): Promise<SessionRef> {
    this.checkQuery(input)
    if (!valid(input.operationId)) throw failure('invalid')
    return this.operations.admit(signal, () => this.operations.create(input, async () => {
      const { hostId, agentId, key } = input
      const registration = this.agents.get(agentId)
      if (!registration) throw failure('not-found')
      const { signal: lifetime } = registration.lifetime
      const { supplierId } = input
      const listed = await this.importable({ hostId, agentId }, lifetime)
      const session = listed.find(candidate => candidate.key === key && candidate.supplierId === supplierId)
      if (!session) throw failure('not-found')
      const subject = { hostId, agentId, cwd: session.cwd, ...supplierId === undefined ? {} : { supplierId } }
      const cwd = await this.trusted(subject, lifetime)
      const carried = { pluginIds: [], mcpServerIds: [] }
      const origin = { kind: 'import', key } as const
      return { provider: registration.provider, signal: lifetime, cwd, directories: [], resources: { carried, origin } }
    }))
  }

  /** @returns The real path of a further directory of a Session, once the user trusts it. */
  private async further(query: TrustQuery, signal: AbortSignal): Promise<string> {
    const directory = await this.trusted(query, signal)
    if (holdsHome(directory)) throw failure('invalid')
    return directory
  }

  async addDirectory(ref: SessionRef, path: string, signal: AbortSignal): Promise<void> {
    const { binding } = this.route(ref, 'add-directory')
    const { agentId, supplierId } = binding
    const subject = { hostId: ref.hostId, agentId, cwd: path, ...supplierId === undefined ? {} : { supplierId } }
    const directory = await this.further(subject, signal)
    await this.act(ref, 'add-directory', signal, (channel, native, scope) => channel.addDirectory?.(native, directory, scope))
  }

  /** @param ref Target of a delegated message.
   * @param operation Stable delivery key.
   * @returns Whether this message already reached the provider or the durable queue.
   */
  accepted(ref: SessionRef, operation: OperationId): boolean {
    this.checkQuery(ref)
    return this.operations.sent(ref.id, operation)?.status === 'accepted' || this.queues.holds(ref.id, operation)
  }

  async send(ref: SessionRef, input: Outgoing, signal: AbortSignal) {
    this.checkQuery(ref)
    if (input.from) this.checkOpen(input.from)
    if (!valid(input.operationId) || !input.prompt.length || !input.prompt.every(hasContent)) throw failure('invalid')
    return this.operations.admit(signal, async () => {
      const reply = input.from && this.descendants(ref.id).some(row => row.id === input.from?.id)
      if (reply) {
        this.checkOpen(ref)
        const target = this.store.state.bindings.find(row => row.id === ref.id)
        if (target && (!target.reachable || !this.registration(target) || target.problem === 'supplier-removed')) {
          return this.operations.enqueue(ref, input, target.problem === 'supplier-removed')
        }
      }
      return input.whenBusy === 'queue' ? this.sendInTurn(ref, input) : this.sendNow(ref, input)
    })
  }

  private sendNow(ref: SessionRef, input: Outgoing): Promise<SendReceipt> {
    return this.queues.letPass(ref.id, () => this.operations.send(ref, input, () => this.channel(ref, 'send')))
  }

  /** Send a message once no turn runs: now, or after those that wait already. */
  private async sendInTurn(ref: SessionRef, input: Outgoing): Promise<SendReceipt> {
    const { binding, channel } = this.channel(ref, 'send')
    // One that waits is never given to the agent by a retry, not even when it was given once without an answer.
    if (this.queues.holds(ref.id, input.operationId)) return this.operations.enqueue(ref, input)
    const isKnown = this.operations.sent(ref.id, input.operationId) !== undefined
    // Such as a command that stops what the turn is for.
    if (isKnown || channel.joinsTurn?.(input.prompt)) return this.sendNow(ref, input)
    const isRunning = binding.status === 'running' || binding.status === 'needs-input'
    if (isRunning || this.queues.isWaitedFor(ref.id)) return this.operations.enqueue(ref, input)
    try {
      return await this.sendNow(ref, input)
    } catch (error) {
      // The agent knows of a turn the index has not heard of yet.
      if (remoteErrorOf(error)?.code !== 'oa/busy') throw error
      return this.operations.enqueue(ref, input)
    }
  }

  /** What the provider tells, with the messages the directory itself has wait. */
  async *follow(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    const end = new AbortController()
    const frames = this.read(ref, 'follow', AbortSignal.any([end.signal, signal]), (channel, native, scope) => channel.follow(native, from, scope))
    const reader = frames[Symbol.asyncIterator]()
    let changed = Promise.withResolvers<undefined>()
    const leaveQueues = this.queues.subscribe(() => { changed.resolve(undefined) })
    let cursor: Cursor | undefined
    // Nothing is told before the conversation itself.
    let shown: SessionState | undefined
    try {
      let next = reader.next()
      while (true) {
        const event = await Promise.race([next, changed.promise])
        if (event === undefined) {
          changed = Promise.withResolvers<undefined>()
          const state = this.queues.view(ref.id)
          if (cursor === undefined || shown === undefined || isDeepStrictEqual(state, shown)) continue
          shown = state
          yield { kind: 'state', cursor, state }
          continue
        }
        if (event.done) return
        const frame = event.value
        cursor = frame.cursor
        this.images.frame(ref.id, frame)
        const rows = frame.kind === 'upsert' ? [frame.row] : []
        for (const row of frame.kind === 'baseline' ? frame.page.rows : rows) await this.confirm(ref, row)
        if (frame.kind === 'baseline') {
          shown = this.queues.view(ref.id)
          const annotated = frame.page.rows.map(row => this.withSender(ref, row))
          yield { ...frame, page: { ...frame.page, rows: annotated, state: { ...frame.page.state, ...shown } } }
        } else if (frame.kind === 'upsert') {
          yield { ...frame, row: this.withSender(ref, frame.row) }
        } else yield frame
        next = reader.next()
      }
    } finally {
      leaveQueues()
      end.abort()
      await reader.return?.()
    }
  }

  async changeQueue(ref: SessionRef, change: QueueChange, signal: AbortSignal): Promise<void> {
    this.checkQuery(ref)
    await this.operations.admit(signal, () => this.queues.change(ref, change))
  }

  async *followTask(ref: SessionRef, taskId: TaskId, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    for await (const frame of this.read(ref, 'follow-task', signal, (channel, native, scope) => channel.followTask?.(native, taskId, from, scope))) {
      this.images.frame(ref.id, frame)
      yield frame
    }
  }

  async earlier(ref: SessionRef, before: ItemId, signal: AbortSignal): Promise<EarlierPage> {
    const page = await this.act(ref, 'earlier', signal, (channel, native, scope) => channel.earlier?.(native, before, scope))
    this.images.rows(ref.id, page.rows)
    return { ...page, rows: page.rows.map(row => this.withSender(ref, row)) }
  }

  private withSender(ref: SessionRef, row: Row): Row {
    const { item } = row
    if (item.kind !== 'update' || item.update.sessionUpdate !== 'user_message_chunk') return row
    const { messageId } = item.update
    const from = this.store.state.sends.find(send => send.id === ref.id && send.messageId === messageId)?.from
    if (!from) return row
    return { ...row, item: { ...item, update: { ...item.update, from } } }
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
    const send = this.operations.sent(ref.id, operationId)
    if (!send && this.queues.holds(ref.id, operationId)) return 'accepted'
    if (!send) throw failure('not-found')
    if (send.status !== 'unknown') return send.status === 'accepted' ? 'accepted' : 'not-delivered'
    const outcome = await this.act(ref, 'reconcile', signal, (channel, native, scope) => channel.reconcile?.(native, send.messageId, scope))
    if (outcome === 'accepted') await this.operations.confirm(ref.id, send.messageId, 'accepted')
    if (outcome === 'not-delivered') await this.operations.forget(ref.id, send.messageId)
    this.sessions.changes.publish()
    return outcome
  }

  async cancel(ref: SessionRef, signal: AbortSignal): Promise<void> {
    this.channel(ref, 'cancel')
    await this.operations.admit(signal, async () => {
      // Before the turn ends: its end would have the next one sent. The turn is stopped whether or not this is stored.
      await this.queues.pause(ref.id)
      const { channel, binding, signal: scope, provider } = this.channel(ref, 'cancel')
      await callProvider(provider.key, 'cancel', this.report, scope, () => channel.cancel(binding.native, scope))
    })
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

  /** Reading needs no provider, so the images of a Session whose agent is away still show.
   * @param ref Session the image belongs to.
   * @param uri Its `file:` address.
   * @param signal Caller cancellation.
   * @returns Its content.
   */
  async image(ref: SessionRef, uri: string, signal: AbortSignal): Promise<ImageBlock> {
    this.checkQuery(ref)
    const waiting = await this.queues.image(ref.id, uri)
    if (waiting) return waiting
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
    if (!registration || !this.roster.offers(query.agentId)) throw failure('not-found')
    const scope = AbortSignal.any([this.scope(signal), registration.lifetime.signal])
    return callProvider(registration.provider.key, operation, this.report, scope, () =>
      call(registration.provider, scope) ?? Promise.reject(failure('unsupported')))
  }

  async close(): Promise<void> {
    this.queues.close()
    this.lifetime.abort()
    await this.operations.stop()
    for (const { lifetime } of this.registrations.values()) lifetime.abort()
    await this.store.close()
  }
}
