import { getParentAddressFromLabels, keepOtherDraftFiles, type AgentHistory } from '@openatelier/contracts-backend'
import { createChatModel, followConnection, type ChatModel, type ChatState, type ChatViewModel } from '../model/index.ts'
import { failedFirst } from '../model/composer/index.ts'
import { changed, draft, savedDraft } from './draft.ts'
import { watchAgents } from './agents.ts'
import { childLink, chatStatus } from '../views/index.ts'
import type { ComponentEvents, TabRecord } from '@openatelier/frontend-canvas'
import type { ModelContext, ModelEvents, ProviderUpdate } from '@openatelier/frontend-plugin-kernel'

// Match the provisional title from Paseo until the agent supplies its own.
function titleOf(state: ChatState) {
  const { session, composer } = state
  if (session.agent?.title) return session.agent.title
  const first = composer.outgoing.find(({ messageId }) => messageId === composer.draftId + ':initial-message') ?? failedFirst(state).at(-1)
  if (!first) return '新对话'
  return first.text.split(/\r?\n/, 1)[0]!.replace(/\s+/g, ' ').slice(0, 60).trim() || first.attachments[0]?.fileName || '新对话'
}

type Owned = {
  model: ChatModel
  tabs: Set<string>
  update(tab: TabRecord): void
  release(): void
}
export function chatKey({ id, hostId, target }: Pick<TabRecord, 'id' | 'hostId' | 'target'>): string {
  return target ? JSON.stringify([hostId, target.agentId]) : 'draft/' + id
}

/** Per-window pool. Tab disposal never stops an agent. Workspace placement can change without changing the agent. */
export class Sessions {
  readonly exposed = ['getSnapshot', 'subscribe', 'commands'] satisfies (keyof ChatViewModel)[]

  // An undo can follow the receipt. Keep only the tab patch, never a closed tab's subscription.
  private completed = new Map<string, Partial<TabRecord>>()
  private previous = new Map<string, TabRecord>()
  private entries = new Map<string, Owned>()
  private readonly mounted = new Map<string, ComponentEvents>()
  private readonly services: ModelContext
  private readonly observeAgents: ReturnType<typeof watchAgents>
  private host: ModelEvents
  private closed = false

  constructor(services: ModelContext) {
    this.services = services
    this.host = services.events
    this.observeAgents = watchAgents(services.api, (agent) => {
      for (const { model } of this.entries.values()) {
        if (model.getSnapshot().session.target?.agentId === agent.id) model.receiveAgent(agent)
      }
    }, (isMissing) => {
      for (const { model } of this.entries.values()) {
        const { target } = model.getSnapshot().session
        if (target && isMissing(target.agentId)) void model.recheckAgent()
      }
    })
  }

  providers(update: ProviderUpdate) {
    for (const { model } of this.entries.values()) model.receiveProviders(update)
  }

  private directory() {
    this.observeAgents(!this.closed && this.services.connection.online && [...this.entries.values()].some(({ model }) => {
      const { connection, target } = model.getSnapshot().session
      return target && connection === 'oa:ready'
    }))
  }

  private create(tab: TabRecord) {
    const model = createChatModel(draft(tab), () => this.host.saved())
    const tabs = new Set([tab.id])
    let applying = false
    let prior = model.getSnapshot()
    let key = chatKey(tab)
    const stop = model.subscribe(() => {
      const state = model.getSnapshot()
      const old = prior
      prior = state
      const target = state.session.target ?? undefined
      if (!tabs.size) {
        if (state.composer.sending) return
        this.completed.set(tab.id, { target, state: savedDraft(state) })
        this.entries.delete(key)
        owner.release()
        return
      }
      if (!old.session.target && target) {
        this.entries.delete(key)
        key = chatKey({ ...tab, target })
        this.entries.set(key, owner)
      }
      if (old.session.connection !== state.session.connection || old.session.target !== state.session.target) this.directory()
      if (!applying && changed(old, state)) {
        this.publish(tabs, { target, state: savedDraft(state) })
      }
      if (chatStatus(old) !== chatStatus(state) || titleOf(state) !== titleOf(old)) {
        this.host.status(tabs, titleOf(state), chatStatus(state))
      }
    })
    const owner: Owned = {
      model, tabs,
      update: (incoming) => {
        const previous = this.previous.get(incoming.id)
        if (!previous) return
        const attach = !prior.session.target && incoming.target
        if (!attach && previous.state === incoming.state) return
        const saved = JSON.stringify(incoming.state)
        if (!attach && (saved === JSON.stringify(previous.state) ||
          saved === JSON.stringify(keepOtherDraftFiles(incoming.state, savedDraft(prior))))) return
        applying = true
        try { model.reconcile(draft(incoming), incoming.target) } finally { applying = false }
      },
      release() {
        stop()
        remove()
        void model.dispose()
      },
    }
    this.entries.set(key, owner)
    const remove = followConnection(model, this.services.api, this.services.connection)
    return owner
  }

  // Tabs can share a model while still holding different uploads from other windows.
  private publish(tabs: Set<string>, patch: Partial<TabRecord>) {
    const shared = new Set<string>()
    for (const id of [...tabs]) {
      const state = keepOtherDraftFiles(this.previous.get(id)?.state, patch.state)
      if (state === patch.state) shared.add(id)
      else this.host.patch(new Set([id]), { ...patch, state })
    }
    if (shared.size) this.host.patch(shared, patch)
  }

  /** Retain one entry per open target even if its card is outside the visible viewport. */
  reconcile(records: TabRecord[]) {
    if (this.closed) return
    const restored = new Map<string, Partial<TabRecord>>()
    const joining = new Map<Owned, TabRecord[]>()
    for (const entry of this.entries.values()) entry.tabs.clear()
    for (const record of records) {
      if (record.kind !== 'oa:chat') continue
      const patch = this.completed.get(record.id)
      this.completed.delete(record.id)
      const recovering = patch && !record.target && draft(record).kept.some(message => message.step === 'sent')
      if (recovering) restored.set(record.id, patch)
      const tab = recovering ? { ...record, ...patch } : record
      const key = chatKey(tab)
      const existing = this.entries.get(key) ?? this.entries.get(chatKey({ id: tab.id }))
      if (!existing) {
        this.create(tab)
        continue
      }
      existing.tabs.add(tab.id)
      if (!this.previous.has(tab.id)) {
        const tabs = joining.get(existing) ?? []
        tabs.push(tab)
        joining.set(existing, tabs)
      } else existing.update(tab)
    }
    this.previous = new Map(records.map(tab => [tab.id, tab]))
    for (const [key, entry] of this.entries) {
      if (entry.tabs.size) continue
      const { session, composer } = entry.model.getSnapshot()
      if (!session.target && composer.sending) continue
      entry.release()
      this.entries.delete(key)
    }
    this.directory()
    // Patching can synchronously reconcile again. Finish membership before publishing any draft.
    for (const [id, patch] of restored) this.publish(new Set([id]), patch)
    for (const [entry, tabs] of joining) {
      const state = savedDraft(entry.model.getSnapshot())
      const added = tabs.filter(tab => JSON.stringify(tab.state) !== JSON.stringify(keepOtherDraftFiles(tab.state, state)))
      if (added.length) this.publish(new Set(added.map(tab => tab.id)), { state })
    }
  }

  model(tab: TabRecord) {
    return this.entries.get(chatKey(tab))?.model
  }

  unfinished(tab: TabRecord) {
    const state = this.model(tab)?.getSnapshot()
    const title = tab.name || (state ? titleOf(state) : '新对话')
    if (state && ['执行中', '等你批准'].includes(chatStatus(state))) return [title + ' · 进程在跑']
    const input = state?.composer
    return input && (input.text || input.attachments.length || input.kept.length) ? [title + ' · 没保存'] : []
  }

  openChild(parent: TabRecord, child: AgentHistory['entries'][number]['agent']) {
    if (!parent.target || child.id === parent.target.agentId) return false
    const { agentId } = parent.target
    const server = this.model(parent)?.getSnapshot().session.bootstrap?.instanceId
    const address = server && getParentAddressFromLabels(child.labels, server)
    if (!address || address.agentId !== agentId || address.serverId !== server) return false
    const events = this.mounted.get(parent.id)
    if (!events) return false
    const { workspaceId } = child
    const target = { agentId: child.id, ...(workspaceId !== undefined && { workspaceId }) }
    events.open(childLink.id, { kind: 'oa:chat', target })
    return true
  }

  observe(tab: TabRecord, events: ComponentEvents) {
    const model = this.model(tab) ?? this.create(tab).model
    let problem: string | undefined
    const update = () => {
      const state = model.getSnapshot()
      const status = chatStatus(state)
      events.status(titleOf(state), status)
      const failure = status === '打不开' ? state.session.error?.code : undefined
      if (problem === failure) return
      problem = failure
      if (!failure) events.unavailable?.()
      else events.unavailable?.({ kind: failure === 'oa:error.not-found' ? 'missing' : 'failed' },
        { label: '重新核对', run: () => { void model.commands.session.refresh() } })
    }
    const unsubscribe = model.subscribe(update)
    this.mounted.set(tab.id, events)
    update()
    return () => {
      if (this.mounted.get(tab.id) === events) this.mounted.delete(tab.id)
      unsubscribe()
    }
  }

  dispose() {
    this.closed = true
    this.observeAgents(false)
    for (const owner of this.entries.values()) owner.release()
    this.entries.clear()
    this.previous.clear()
    this.completed.clear()
    this.mounted.clear()
  }
}
