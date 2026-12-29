import { createChatModel, type ChatModel } from '@openatelier/plugin-chat/model'
import { childLink, chatStatus, mountChatContent } from '@openatelier/plugin-chat/views'
import type { ComponentEvents, TabRecord } from '@openatelier/frontend-canvas'
import type { PageConnection } from './connection.ts'

type Owned = {
  model: ChatModel
  tabs: Set<string>
  release(): void
}
type Host = {
  patch(ids: ReadonlySet<string>, patch: Partial<TabRecord>): void
  status(ids: ReadonlySet<string>, title: string, status: string): void
}

export function chatKey(tab: Pick<TabRecord, 'id' | 'target'>): string {
  const target = tab.target
  return target ? JSON.stringify([target.instanceId, target.workspaceId, target.agentId]) : 'draft/' + tab.id
}

/** Per-window pool. Tab disposal never stops an agent. No identity is shared across workspaces. */
export class Sessions {
  private entries = new Map<string, Owned>()
  private readonly mounted = new Map<string, ComponentEvents>()
  private connection: PageConnection
  private host: Host
  private closed = false

  constructor(connection: PageConnection, host: Host) {
    this.connection = connection
    this.host = host
  }

  private create(tab: TabRecord) {
    const model = createChatModel({
      ...(tab.target && { target: tab.target }),
      ...(tab.draft && { draft: tab.draft }),
      ...(tab.provider && { provider: tab.provider }),
      ...(tab.pendingMessageId && { pendingMessageId: tab.pendingMessageId }),
    })
    const tabs = new Set([tab.id])
    let prior = model.getSnapshot()
    let key = chatKey(tab)
    const remove = this.connection.add(model)
    const stop = model.subscribe(() => {
      const state = model.getSnapshot()
      const old = prior
      prior = state
      const target = state.target ?? undefined
      if (state.target !== old.target) {
        this.entries.delete(key)
        key = chatKey({ id: tab.id, target })
        this.entries.set(key, owner)
      }
      if (old.draft !== state.draft || old.provider !== state.provider ||
        old.target !== state.target || old.pending?.messageId !== state.pending?.messageId) {
        this.host.patch(tabs, { target, draft: state.draft || undefined, provider: state.provider ?? undefined,
          pendingMessageId: state.pending?.messageId })
      }
      if (chatStatus(old) !== chatStatus(state) || state.agent?.title !== old.agent?.title) {
        this.host.status(tabs, state.agent?.title || '新对话', chatStatus(state))
      }
    })
    const owner: Owned = {
      model, tabs,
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
    for (const entry of this.entries.values()) entry.tabs.clear()
    for (const tab of records) {
      if (tab.kind !== 'oa:chat') continue
      const key = chatKey(tab)
      const existing = this.entries.get(key)
      if (existing) existing.tabs.add(tab.id)
      else this.create(tab)
    }
    for (const [key, entry] of this.entries) {
      if (entry.tabs.size) continue
      entry.release()
      this.entries.delete(key)
    }
  }

  model(tab: TabRecord) {
    return this.entries.get(chatKey(tab))?.model
  }

  openChild(parent: TabRecord, child: { id: string; parentAgentId?: string }) {
    if (!parent.target || parent.target.agentId !== child.parentAgentId || child.id === parent.target.agentId) return false
    const events = this.mounted.get(parent.id)
    if (!events) return false
    events.open(childLink.id, { kind: 'oa:chat', target: { ...parent.target, agentId: child.id } })
    return true
  }

  mount(body: HTMLElement, tab: TabRecord, events: ComponentEvents) {
    const model = this.model(tab) ?? this.create(tab).model
    let problem: string | undefined
    const update = () => {
      const state = model.getSnapshot()
      const status = chatStatus(state)
      events.status(state.agent?.title || '新对话', status)
      const failure = status === '打不开' ? state.error?.code : undefined
      if (problem === failure) return
      problem = failure
      if (!failure) events.unavailable?.()
      else events.unavailable?.({ kind: failure === 'oa:error.not-found' ? 'missing' : 'failed' },
        { label: '重新核对', run: () => { void model.refresh() } })
    }
    const unsubscribe = model.subscribe(update)
    const view = mountChatContent(body, model, {
      onReconnect: () => this.connection.reconnect(),
      onRead: scroll => events.update({ scroll }),
      ...(tab.scroll === undefined ? {} : { scroll: tab.scroll }),
    })
    this.mounted.set(tab.id, events)
    update()
    return { ...view, dispose: () => {
      if (this.mounted.get(tab.id) === events) this.mounted.delete(tab.id)
      unsubscribe()
      view.dispose()
    } }
  }

  dispose() {
    this.closed = true
    for (const owner of this.entries.values()) owner.release()
    this.entries.clear()
    this.mounted.clear()
  }
}
