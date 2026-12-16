/** One local Host maps public Session references to registered provider generations. */
import { isAbsolute, normalize } from 'node:path'
import type {
  AgentEntry, AgentId, Answer, CatalogQuery, CatalogFrame, ConversationFrame, CreateInput, Cursor,
  IndexFrame, IndexQuery, RequestId, SendInput, SessionEntry, SessionRef, Capability,
} from '@openatelier/agent-contracts/public'
import type { AgentProvider, EmbeddedClaim, Mutation, ProviderKey, ProviderRegistry } from '@openatelier/agent-contracts/host'
import { applyFrame, type Registration, present } from './bindings.ts'
import { type Binding, type IndexStore, type Snapshot } from './index-store.ts'
import { callProvider, failure, providerFailure, type Report } from './failures.ts'
import { Operations } from './operations.ts'
import { SharedFeed } from './subscriptions.ts'

function validText(value: string): boolean { return !!value.trim() && !value.includes('\0') }
function valid(value: string): boolean { return validText(value) && value.trim() === value }

function check(signal: AbortSignal): void {
  if (signal.aborted) throw failure('cancelled')
}

class AgentView {
  readonly entries = new Map<AgentId, AgentEntry>()
  readonly ready = new Set<Registration>()
  readonly feed: SharedFeed<Registration>

  constructor(query: CatalogQuery, timeoutMs: number, report: Report) {
    this.feed = new SharedFeed(timeoutMs, (registration) => {
      for (const id of registration.provider.agentIds) {
        this.entries.set(id, {
          hostId: query.hostId, id, label: '', availability: 'loading', login: 'checking',
          models: [], modes: [], defaults: {}, capabilities: [],
        })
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
      for (const id of registration.provider.agentIds) {
        const agent = this.entries.get(id)
        if (agent) this.entries.set(id, { ...agent, availability: 'unreachable', capabilities: [] })
      }
      if (registration.lifetime.signal.aborted) this.ready.delete(registration)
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
  readonly operations: Operations

  constructor(private readonly store: IndexStore, private readonly timeoutMs: number,
    private readonly report: Report) {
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
        if (this.registrations.get(provider.key) !== registration) break
        ready()
        this.loaded.add(registration)
        this.offline.delete(registration)
        this.sessions.changes.publish()
      }
    }, unavailable)
    this.operations = new Operations(store, () => { this.sessions.changes.publish() }, report,
      row => this.reconcile(row), key => this.registrations.get(key))
  }

  private async reconcile(row: Snapshot['creates'][number]): Promise<void> {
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
    for (const view of this.catalogs.values()) view.feed.attach(registration)
    this.sessions.attach(registration)
    this.sessions.changes.publish()
    return () => {
      if (this.registrations.get(provider.key) !== registration) return
      this.registrations.delete(provider.key)
      this.loaded.delete(registration)
      this.offline.delete(registration)
      for (const id of provider.agentIds) this.agents.delete(id)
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
    const read = () => [...view.entries.values()].sort((a, b) => a.id.localeCompare(b.id))
    const close = (): void => {
      release()
      if (!view.feed.active && this.catalogs.get(key) === view) this.catalogs.delete(key)
      signal.removeEventListener('abort', close)
    }
    signal.addEventListener('abort', close, { once: true })
    return { view, read, close }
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

  private registration(row: Binding): Registration | undefined {
    const current = this.registrations.get(row.native.provider)
    if (!current || this.offline.has(current) || current.provider.instance !== row.native.instance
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
      .map(row => present(row, query.hostId, !!this.registration(row)))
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

  async mutate(ref: SessionRef, command: Mutation, signal: AbortSignal): Promise<void> {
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
      if (!registration) throw failure('not-found')
      const query = { hostId: input.hostId, cwd: input.cwd }
      const entries = await this.listAgents(query, registration.lifetime.signal, input.agentId)
      const agent = entries.find(entry => entry.id === input.agentId)
      if (!agent || agent.availability !== 'ready') throw failure('offline')
      if (agent.login === 'required') throw failure('login-required')
      if (!agent.capabilities.includes('create')) throw failure('unsupported')
      if ((input.modelId !== undefined && !agent.models.some(choice => choice.id === input.modelId))
        || (input.modeId !== undefined && !agent.modes.some(choice => choice.id === input.modeId))) throw failure('invalid')
      return { provider: registration.provider, signal: registration.lifetime.signal }
    }))
  }

  async send(ref: SessionRef, input: SendInput, signal: AbortSignal) {
    this.checkQuery(ref)
    if (!valid(input.operationId) || !input.prompt.length || input.prompt.some(block => !validText(block.text))) throw failure('invalid')
    return this.operations.admit(signal, () => this.operations.send(ref, input, () => this.channel(ref, 'send')))
  }

  async *follow(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    check(signal)
    const route = this.channel(ref, 'follow')
    const scope = AbortSignal.any([signal, route.signal])
    try {
      for await (const frame of route.channel.follow(route.binding.native, from, scope)) {
        if (scope.aborted) break
        const rows = frame.kind === 'baseline' ? frame.page.rows : []
        if (frame.kind === 'upsert') await this.confirm(ref, frame.row)
        for (const row of rows) await this.confirm(ref, row)
        yield frame
      }
    } catch (error) {
      if (!scope.aborted) throw providerFailure(error, route.provider.key, 'follow', this.report, scope)
    }
    if (route.signal.aborted && !signal.aborted) throw failure('offline')
  }

  private async confirm(ref: SessionRef, row: import('@openatelier/agent-contracts/public').Row) {
    const { item } = row
    if (item.kind === 'update' && item.update.sessionUpdate === 'user_message_chunk') {
      await this.operations.confirm(ref.id, item.update.messageId, 'accepted')
    }
  }

  async respond(ref: SessionRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<void> {
    if (!valid(requestId)) throw failure('invalid')
    await this.operations.admit(signal, async () => {
      const route = this.channel(ref, 'respond')
      await callProvider(route.provider.key, 'respond', this.report, route.signal, () =>
        route.channel.respond(route.binding.native, requestId, answer, route.signal))
    })
  }

  async cancel(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.operations.admit(signal, async () => {
      const route = this.channel(ref, 'cancel')
      await callProvider(route.provider.key, 'cancel', this.report, route.signal, () => route.channel.cancel(route.binding.native, route.signal))
    })
  }

  async close(): Promise<void> {
    this.lifetime.abort()
    await this.operations.stop()
    for (const { lifetime } of this.registrations.values()) lifetime.abort()
    await this.store.close()
  }
}
