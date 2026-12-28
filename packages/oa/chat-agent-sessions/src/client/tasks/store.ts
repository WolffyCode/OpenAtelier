/** One task subscription per host window. Each open parent owns its latest successful lists. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AgentBackgroundWorkItem, AgentSnapshotPayload, HostBackend, SessionOutboundMessage } from '@openatelier/backend-contract'
import { TaskFeed, taskError, type Child } from './feed.ts'

type Host = Pick<HostBackend, 'events' | 'tasks'>
type Work = AgentBackgroundWorkItem
const retryDelayMs = 2_000
const maxRetries = 3
type Update = Extract<SessionOutboundMessage, { type: 'agent.provider_subagents.update' }>['payload']
type Stop = { item: Work; status: 'stopping' | 'waiting' } | { item: Work; status: 'failed' | 'gone'; reason: string }

interface TaskState {
  subagents: readonly Child[]
  background: readonly Work[]
  stops: ReadonlyMap<string, Stop>
  subagentError?: string | undefined
  backgroundError?: string | undefined
}

/**
 * @param agent - Current managed child snapshot, not the historical call that opened it.
 * @returns The task state for the current capsule.
 */
export function managedStatus(agent: AgentSnapshotPayload): 'running' | 'failed' | 'completed' {
  if (agent.status === 'error') return 'failed'
  if (agent.status === 'running' || agent.status === 'initializing') return 'running'
  return 'completed'
}

/**
 * @param item - One background command or monitor, not a CLI subagent.
 * @returns Whether this exact instance can be stopped.
 */
export function canStop(item: Work): boolean {
  return item.canStop === true && Boolean(item.stopToken)
}

function applyChild(children: Map<string, Child>, id: string, task: Child | undefined): void {
  if (!task || task.archivedAt) children.delete(id)
  else children.set(id, task)
}

/** Task lists and open provider histories belonging to one parent. */
export class ParentTasks {
  private readonly feeds = new Map<string, TaskFeed>()
  private pending: Map<string, Child | undefined> | undefined
  private backgroundVersion = 0
  private disposed = false
  /** Last good results and independent stale indicators. */
  readonly state = createSnapshotStore<TaskState>({ subagents: [], background: [], stops: new Map() })

  /**
   * @param tasks - Backend methods for this host.
   * @param agent - Parent snapshot; the background summary determines whether the list needs reading.
   */
  constructor(private readonly tasks: HostBackend['tasks'], private agent: AgentSnapshotPayload) {}

  /** @param agent - A replacement parent snapshot from the conversation list. */
  snapshot(agent: AgentSnapshotPayload): void {
    const previous = this.agent.backgroundWork
    this.agent = agent
    if (!agent.backgroundWork && previous) this.background([])
    if (agent.backgroundWork && !previous) void this.readBackground()
  }

  /** @returns Completion of fresh reads. A failed list retains its previous items. */
  async refresh(): Promise<void> {
    if (this.disposed) return
    const reads = [this.readChildren()]
    if (this.agent.backgroundWork) reads.push(this.readBackground())
    await Promise.all(reads)
  }

  /** Refresh the opened histories after a new subscription snapshot. */
  resume(): void {
    void this.refresh()
    for (const feed of this.feeds.values()) void feed.resume()
  }

  /** @param error - Failure that made both lists stale. */
  stale(error: unknown): void {
    const reason = taskError(error)
    this.state.set({ ...this.state.getSnapshot(), subagentError: reason, backgroundError: reason })
  }

  /**
   * @param task - Descriptor selected from this conversation.
   * @returns A shared read-only feed for this child.
   */
  history(task: Child): TaskFeed {
    const known = this.feeds.get(task.id)
    if (known) return known
    const feed = new TaskFeed(this.tasks, task)
    this.feeds.set(task.id, feed)
    return feed
  }

  /** @param id - Child whose last reader closed. */
  closeHistory(id: string): void {
    this.feeds.get(id)?.dispose()
    this.feeds.delete(id)
  }

  /** @param event - One descriptor change or live row addressed to this parent. */
  receive(event: Update): void {
    if (event.kind === 'timeline') {
      void this.feeds.get(event.subagentId)?.receive(event)
      return
    }
    if (event.kind === 'remove') this.change(event.subagentId, undefined)
    else this.change(event.subagent.id, event.subagent)
  }

  /** @param items - The whole current list. A stop acknowledgement alone does not remove a row. */
  background(items: readonly Work[]): void {
    this.backgroundVersion++
    const current = this.state.getSnapshot()
    const stops = new Map(current.stops)
    for (const [id, stop] of stops) {
      if (items.some(item => item.id === id)) {
        if (stop.status === 'gone') stops.set(id, { ...stop, status: 'failed' })
        continue
      }
      if (stop.status === 'waiting') stops.delete(id)
      else if (stop.status === 'failed') stops.set(id, { ...stop, status: 'gone' })
    }
    this.state.set({ ...current, background: items, stops, backgroundError: undefined })
  }

  /**
   * @param id - Background item to stop or retry, resolved against the most recent list each time.
   * @returns Completion of the stop attempt; the row holds its outcome.
   */
  async stop(id: string): Promise<void> {
    const current = this.state.getSnapshot()
    const item = current.background.find(work => work.id === id)
    const prior = current.stops.get(id)
    if (!item || !canStop(item) || prior?.status === 'stopping' || prior?.status === 'waiting') return
    this.state.set({ ...current, stops: new Map(current.stops).set(id, { item, status: 'stopping' }) })
    let reason: string | undefined
    try {
      await this.tasks.stopBackground(this.agent.id, item)
    } catch (error) {
      reason = taskError(error)
    }
    if (this.disposed) return
    const latest = this.state.getSnapshot()
    const stops = new Map(latest.stops)
    const active = latest.background.find(work => work.id === id)
    if (reason !== undefined) stops.set(id, { item, status: active ? 'failed' : 'gone', reason })
    else if (active) stops.set(id, { item, status: 'waiting' })
    else stops.delete(id)
    this.state.set({ ...latest, stops })
  }

  /** @param id - Dismiss the notice for a task which disappeared before its stop failed. */
  dismiss(id: string): void {
    const current = this.state.getSnapshot()
    if (current.stops.get(id)?.status !== 'gone') return
    const stops = new Map(current.stops)
    stops.delete(id)
    this.state.set({ ...current, stops })
  }

  /**
   * @param ids - Explicit selection of finished provider tasks. Empty on the wire would mean archive all.
   * @returns Completion of the requested archives. Skipped tasks remain in the list.
   */
  async archive(ids: readonly string[]): Promise<void> {
    const requested = new Set(ids)
    const done = this.state.getSnapshot().subagents.filter(child => child.status !== 'running' && requested.has(child.id))
    const subagentIds = [...requested].filter(id => done.some(task => task.id === id))
    if (!subagentIds.length) return
    const result = await this.tasks.archiveSubagents(this.agent.id, { subagentIds })
    if (this.disposed) return
    for (const { subagentId } of result.archived) {
      if (!result.skippedIds.includes(subagentId)) this.change(subagentId, undefined)
    }
  }

  /** Discard pending reads and stop accepting late updates. */
  dispose(): void {
    this.disposed = true
    this.pending = undefined
    this.backgroundVersion++
    for (const feed of this.feeds.values()) feed.dispose()
    this.feeds.clear()
  }

  private change(id: string, task: Child | undefined): void {
    this.pending?.set(id, task)
    const state = this.state.getSnapshot()
    const children = new Map(state.subagents.map(child => [child.id, child]))
    applyChild(children, id, task)
    if (task) this.feeds.get(id)?.update(task)
    this.state.set({ ...state, subagents: [...children.values()] })
  }

  private async readChildren(): Promise<void> {
    const meanwhile = new Map<string, Child | undefined>()
    this.pending = meanwhile
    try {
      const page = await this.tasks.subagents(this.agent.id)
      if (this.pending !== meanwhile) return
      const children = new Map<string, Child>()
      for (const child of page.subagents) applyChild(children, child.id, child)
      for (const [id, child] of meanwhile) applyChild(children, id, child)
      for (const [id, child] of children) this.feeds.get(id)?.update(child)
      this.state.set({ ...this.state.getSnapshot(), subagents: [...children.values()], subagentError: undefined })
    } catch (error) {
      if (this.pending === meanwhile) this.state.set({ ...this.state.getSnapshot(), subagentError: taskError(error) })
    } finally {
      if (this.pending === meanwhile) this.pending = undefined
    }
  }

  private async readBackground(): Promise<void> {
    const version = ++this.backgroundVersion
    try {
      const items = await this.tasks.background(this.agent.id)
      if (this.backgroundVersion === version) this.background(items)
    } catch (error) {
      if (this.backgroundVersion === version) this.state.set({ ...this.state.getSnapshot(), backgroundError: taskError(error) })
    }
  }
}

/** The window subscribes once regardless of the number of conversations open. */
export class TaskStore {
  private readonly parents = new Map<string, ParentTasks>()
  private watch: ReturnType<Host['events']['watch']> | undefined
  private ready = false
  private connected = true
  private retries = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  /** @param host - Backend for the window's host. */
  constructor(private readonly host: Host) {}

  /**
   * @param agent - Parent conversation on this host.
   * @returns The lists scoped to that parent.
   */
  open(agent: AgentSnapshotPayload): ParentTasks {
    const known = this.parents.get(agent.id)
    if (known) {
      known.snapshot(agent)
      return known
    }
    const tasks = new ParentTasks(this.host.tasks, agent)
    this.parents.set(agent.id, tasks)
    if (this.ready) void tasks.refresh()
    else if (this.connected && !this.timer) this.openWatch()
    return tasks
  }

  /** @param connected - Reopen a failed event stream only after the host itself is back online. */
  connection(connected: boolean): void {
    this.connected = connected
    clearTimeout(this.timer)
    this.timer = undefined
    if (connected) this.openWatch()
  }

  private openWatch(): void {
    if (!this.connected || this.watch || !this.parents.size) return
    const watch = this.host.events.watch(['agent.provider_subagents.update', 'agent.background_work.update'])
    this.watch = watch
    void this.listen(watch).catch((error: unknown) => {
      if (this.watch !== watch) return
      this.watch = undefined
      this.ready = false
      if (!this.connected) return
      if (this.retries >= maxRetries) {
        for (const parent of this.parents.values()) parent.stale(error)
        return
      }
      this.retries++
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.openWatch()
      }, retryDelayMs)
    })
  }

  /** @param agentId - Parent whose last reader closed. */
  close(agentId: string): void {
    this.parents.get(agentId)?.dispose()
    this.parents.delete(agentId)
    if (!this.parents.size) this.dispose()
  }

  /** Release the window's subscription and all of its parent stores. */
  dispose(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.retries = 0
    this.watch?.dispose()
    this.watch = undefined
    this.ready = false
    for (const parent of this.parents.values()) parent.dispose()
    this.parents.clear()
  }

  private async listen(watch: ReturnType<Host['events']['watch']>): Promise<void> {
    for await (const item of watch) {
      if (this.watch !== watch) return
      if (item.kind === 'snapshot') {
        this.ready = true
        this.retries = 0
        for (const parent of this.parents.values()) parent.resume()
      } else if (item.value.type === 'agent.background_work.update') {
        const { agentId, items } = item.value.payload
        this.parents.get(agentId)?.background(items)
      } else if (item.value.type === 'agent.provider_subagents.update') {
        const event = item.value.payload
        const id = event.kind === 'upsert' ? event.subagent.parentAgentId : event.parentAgentId
        this.parents.get(id)?.receive(event)
      }
    }
  }
}
