import { getParentAddressFromLabels, type AgentHistory } from '@openatelier/contracts-backend'
import { createChatModel, type ChatModel, type ChatState } from '../model/index.ts'
import { childLink, chatStatus } from '../views/index.ts'
import type { ComponentEvents, TabRecord } from '@openatelier/frontend-canvas'
import type { ModelEvents, PluginConnection } from '@openatelier/frontend-plugin-kernel'

type Owned = {
  model: ChatModel
  tabs: Set<string>
  update(tab: TabRecord): void
  release(): void
}
export function chatKey(tab: Pick<TabRecord, 'id' | 'target'>): string {
  const target = tab.target
  return target ? JSON.stringify([target.instanceId, target.agentId]) : 'draft/' + tab.id
}

function draft(tab: TabRecord) {
  const saved = tab.state
  const fields = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const error = fields.failure
  const failure = error && typeof error === 'object' && !Array.isArray(error) && typeof error.name === 'string'
    ? { name: error.name, ...(typeof error.code === 'string' && { code: error.code }) } : undefined
  // A copied tab gets its own creation key, even when the original still has a pending draft.
  return {
    target: tab.target, draftId: tab.id,
    text: typeof fields.text === 'string' ? fields.text : '',
    failure, pending: typeof fields.pending === 'string' ? fields.pending : undefined,
    unsent: typeof fields.unsent === 'string' ? fields.unsent : undefined,
    provider: !tab.target && typeof fields.provider === 'string' ? fields.provider : undefined,
  }
}

function savedDraft({ session, composer, choices }: ChatState) {
  const { text, pending, unsent, error } = composer
  if (session.target && !text && !pending && !unsent && !error) return undefined
  const provider = choices.draft.provider
  return {
    ...(!session.target && provider && { provider }), text,
    ...(pending && { pending }), ...(unsent && { unsent }),
    ...(error && { failure: { name: error.name, ...(error.code && { code: error.code }) } }),
  }
}

function changed(old: ChatState, state: ChatState) {
  return old.composer.text !== state.composer.text || old.composer.pending !== state.composer.pending ||
    old.composer.unsent !== state.composer.unsent || old.composer.error !== state.composer.error ||
    old.choices.draft.provider !== state.choices.draft.provider || old.session.target !== state.session.target
}

/** Per-window pool. Tab disposal never stops an agent. Workspace placement can change without changing the agent. */
export class Sessions {
  readonly exposed = ['getSnapshot', 'subscribe', 'commands']

  // An undo can follow the receipt. Keep only the tab patch, never a closed tab's subscription.
  private completed = new Map<string, Partial<TabRecord>>()
  private previous = new Map<string, TabRecord>()
  private entries = new Map<string, Owned>()
  private readonly mounted = new Map<string, ComponentEvents>()
  private connection: PluginConnection
  private host: ModelEvents
  private closed = false

  constructor(connection: PluginConnection, host: ModelEvents) {
    this.connection = connection
    this.host = host
  }

  private create(tab: TabRecord) {
    const model = createChatModel(draft(tab))
    const tabs = new Set([tab.id])
    let applying = false
    let prior = model.getSnapshot()
    let key = chatKey(tab)
    const remove = this.connection.add(model)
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
        key = chatKey({ id: tab.id, target })
        this.entries.set(key, owner)
      }
      if (!applying && changed(old, state)) {
        this.host.patch(tabs, { target, state: savedDraft(state) })
      }
      if (chatStatus(old) !== chatStatus(state) || state.session.agent?.title !== old.session.agent?.title) {
        this.host.status(tabs, state.session.agent?.title || '新对话', chatStatus(state))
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
        if (!attach && (saved === JSON.stringify(previous.state) || saved === JSON.stringify(savedDraft(prior)))) return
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
    return owner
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
      const recovering = patch && !record.target && draft(record).pending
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
    // Patching can synchronously reconcile again. Finish membership before publishing any draft.
    for (const [id, patch] of restored) this.host.patch(new Set([id]), patch)
    for (const [entry, tabs] of joining) {
      const state = savedDraft(entry.model.getSnapshot())
      if (!state) continue
      const added = tabs.filter(tab => JSON.stringify(tab.state) !== JSON.stringify(state))
      if (added.length) this.host.patch(new Set(added.map(tab => tab.id)), { state })
    }
  }

  model(tab: TabRecord) {
    return this.entries.get(chatKey(tab))?.model
  }

  unfinished(tab: TabRecord) {
    const state = this.model(tab)?.getSnapshot()
    const title = tab.name || state?.session.agent?.title || '新对话'
    if (state && ['执行中', '正在开', '等你批准'].includes(chatStatus(state))) return [title + ' · 进程在跑']
    const input = state?.composer
    return input && (input.text || input.attachments.length || input.unsent || input.pending) ? [title + ' · 没保存'] : []
  }

  openChild(parent: TabRecord, child: AgentHistory['entries'][number]['agent']) {
    if (!parent.target || child.id === parent.target.agentId) return false
    const { instanceId, agentId } = parent.target
    const address = getParentAddressFromLabels(child.labels, instanceId)
    if (address?.agentId !== agentId || address.serverId !== instanceId) return false
    const events = this.mounted.get(parent.id)
    if (!events) return false
    const { workspaceId } = child
    const target = { instanceId, agentId: child.id, ...(workspaceId !== undefined && { workspaceId }) }
    events.open(childLink.id, { kind: 'oa:chat', target })
    return true
  }

  observe(tab: TabRecord, events: ComponentEvents) {
    const model = this.model(tab) ?? this.create(tab).model
    let problem: string | undefined
    const update = () => {
      const state = model.getSnapshot()
      const status = chatStatus(state)
      events.status(state.session.agent?.title || '新对话', status)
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
    for (const owner of this.entries.values()) owner.release()
    this.entries.clear()
    this.previous.clear()
    this.completed.clear()
    this.mounted.clear()
  }
}
