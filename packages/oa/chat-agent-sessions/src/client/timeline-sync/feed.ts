/** A timeline subscription lives with the session binding, not with a particular DSH journal window. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AgentStreamMessage, HostBackend, KernelStatus } from '@openatelier/backend-contract'
import { TimelineFold, startsTurn, type TimelineRow } from './fold.ts'
import { TimelineSync } from './sync.ts'
import { TurnLog } from './turns.ts'

type Timeline = Pick<HostBackend['timeline'], 'watch' | 'fetch'>
type Read = ReturnType<TimelineSync['replace']>
type Older = NonNullable<ReturnType<TimelineSync['older']>>
const retryDelayMs = 2_000
const maxRetries = 3

/** Coverage shared by prompt navigation and full-text search. */
export interface HistoryWindow {
  readonly epoch: string
  readonly firstSeq: number
  readonly hasOlder: boolean
  readonly rewind?: number
}

function disconnected(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error &&
    (error.code === 'DAEMON_CONNECTION_LOST' || error.code === 'oa/kernel-offline')
}

/** Owns live delivery and outstanding reads for one open agent. */
export class TimelineFeed {
  private readonly sync: TimelineSync
  private readonly fold = new TimelineFold()
  private watch: ReturnType<Timeline['watch']> | undefined
  private readonly initial = Promise.withResolvers<void>()
  private active = false
  private ready = false
  private disposed = false
  private keep = false
  private online = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  /** Stays until the missing history arrives, whatever else is delivered in the meantime. */
  private problem: unknown
  private previous: Promise<boolean> | undefined
  /** Terminal events and the snapshot from the conversation list meet here. */
  readonly turns = new TurnLog()
  /** Data notifications and the last unhandled read failure. */
  readonly status = createSnapshotStore<{ revision: number; error?: unknown }>({ revision: 0 })
  /** Search coverage, absent until the first page arrives. */
  readonly window = createSnapshotStore<HistoryWindow | undefined>(undefined)

  /**
   * @param timeline - Current host's read and subscription methods.
   * @param agentId - Agent whose history is subscribed.
   */
  constructor(private readonly timeline: Timeline, readonly agentId: string) {
    this.sync = new TimelineSync(agentId)
  }

  /** A redraw uses the same local rows without re-reading history. */
  get rows(): readonly TimelineRow[] {
    const epoch = this.sync.epoch
    if (!epoch) return []
    return this.fold.foldRows(epoch, this.sync.entries)
  }

  /** @returns Readiness of the first page. An initial read error reaches DSH directly. */
  start(): Promise<void> {
    if (this.disposed) return Promise.reject(new DOMException('Timeline closed', 'AbortError'))
    if (!this.active) {
      this.active = true
      this.open()
    }
    return this.initial.promise
  }

  /** @param state - The window's connection state. A surviving watch supplies its own fresh snapshot. */
  connection(state: KernelStatus['state']): void {
    this.turns.connection(state)
    this.online = state === 'online'
    if (!this.online) clearTimeout(this.timer)
    else if (this.active && !this.watch && !this.disposed) this.open()
  }

  /** Retain the binding for one local window rebuild. */
  redraw(): void {
    this.keep = true
  }

  /** Called when the journal reader closes, including a deliberate redraw. */
  release(): void {
    if (!this.keep) this.dispose()
    this.keep = false
  }

  /** Unbinding the session always ends live delivery, even during a pending redraw. */
  dispose(): void {
    this.disposed = true
    clearTimeout(this.timer)
    this.watch?.dispose()
    this.watch = undefined
    if (this.active && !this.ready) this.initial.reject(new DOMException('Timeline closed', 'AbortError'))
  }

  /** @returns Completion of a manual retry, or a new subscription when the old one failed. */
  async retry(): Promise<void> {
    if (this.disposed || !this.online) return
    this.retries = 0
    clearTimeout(this.timer)
    if (!this.watch) {
      this.open()
      return
    }
    const read = this.sync.retry()
    if (read) await this.forward(read)
  }

  /** @returns Completion of the authoritative reload, leaving visible history intact until the page arrives. */
  async replace(): Promise<void> {
    if (this.disposed) return
    clearTimeout(this.timer)
    this.retries = 0
    await this.forward(this.sync.replace())
  }

  /**
   * @param jump - Use prompt-sized pages while navigating; ordinary scrolling uses the normal page size.
   * @returns Whether another contiguous page was added. Concurrent callers share a read.
   */
  older(jump = false): Promise<boolean> {
    if (this.previous) return this.previous
    if (this.disposed) return Promise.resolve(false)
    const read = this.sync.older(jump)
    if (!read) return Promise.resolve(false)
    this.previous = this.prepend(read).finally(() => { this.previous = undefined })
    return this.previous
  }

  /**
   * @param seq - Target source position shared by search and prompt navigation.
   * @param signal - Stop requesting pages when navigation is superseded.
   * @returns Whether the requested position is covered in the original epoch.
   */
  async readBack(seq: number, signal: AbortSignal): Promise<boolean> {
    const epoch = this.sync.epoch
    while (!signal.aborted && !this.disposed && epoch === this.sync.epoch) {
      const first = this.sync.entries[0]
      if (first && first.seqStart <= seq) return seq <= (this.sync.cursor?.seq ?? 0)
      if (!this.sync.hasOlder || !await this.older(true)) return false
    }
    return false
  }

  private async prepend(read: Older): Promise<boolean> {
    try {
      const page = await this.timeline.fetch(this.agentId, read)
      if (this.disposed || !this.sync.owns(read)) return false
      const joined = this.sync.acceptOlder(read, page)
      if (!joined && this.sync.replacement) await this.forward(this.sync.replacement)
      this.publish()
      return joined
    } catch (error) {
      this.sync.fail(read)
      throw error
    }
  }

  private open(): void {
    const watch = this.sync.open(this.timeline)
    this.watch = watch
    void this.consume(watch).catch((error: unknown) => {
      if (this.disposed || watch !== this.watch) return
      this.watch = undefined
      // The host connection owns offline recovery. A watch may also end alone if a reader falls behind.
      if (!this.online) return
      if (this.retries >= maxRetries) {
        this.failed(error)
        return
      }
      this.later(() => {
        if (!this.watch) this.open()
      })
    })
  }

  /** One timer for both recoveries, so that closing leaves none behind. */
  private later(run: () => void): void {
    clearTimeout(this.timer)
    this.retries++
    this.timer = setTimeout(() => {
      if (this.online && !this.disposed) run()
    }, retryDelayMs)
  }

  private async consume(watch: ReturnType<Timeline['watch']>): Promise<void> {
    for await (const item of watch) {
      if (this.disposed || this.watch !== watch) return
      if (item.kind === 'snapshot') {
        clearTimeout(this.timer)
        this.retries = 0
      } else if (item.value.type === 'agent_stream') {
        const { payload } = item.value
        if (payload.agentId !== this.agentId || !this.record(payload)) continue
      }
      const read = this.sync.watch(item)
      if (item.kind === 'snapshot' && !read) this.problem = undefined
      if (read) void this.forward(read).catch((error: unknown) => { this.failed(error) })
      if (item.kind === 'update' || !read) this.publish()
    }
  }

  private record({ event, timestamp }: AgentStreamMessage['payload']): boolean {
    switch (event.type) {
      case 'timeline':
        if (event.turnId && startsTurn(event.item)) this.turns.prompt(event.turnId)
        return true
      case 'turn_started':
      case 'turn_completed':
      case 'turn_failed':
      case 'turn_canceled':
        this.turns.record(event, timestamp)
        return true
      default:
        // Permission, attention and thread events are owned by other subscriptions.
        return false
    }
  }

  private async forward(first: Read): Promise<void> {
    let read: Read | undefined = first
    while (read) {
      const request: Read = read
      try {
        const page = await this.timeline.fetch(this.agentId, read)
        if (this.disposed || !this.sync.owns(read)) return
        read = this.sync.accept(read, page)
      } catch (error) {
        if (this.disposed || !this.sync.fail(request)) return
        // The next snapshot reads again.
        if (disconnected(error) || (this.ready && !this.watch)) return
        if (!this.ready || this.retries >= maxRetries) throw error
        if (this.online) {
          this.later(() => {
            const next = this.sync.retry()
            if (next) void this.forward(next).catch((failure: unknown) => { this.failed(failure) })
          })
        }
        return
      }
      this.retries = 0
      if (!read && this.watch) this.problem = undefined
      this.publish()
    }
    if (!this.disposed && !this.ready) {
      this.ready = true
      this.initial.resolve()
    }
  }

  private failed(error: unknown): void {
    if (this.disposed) return
    if (!this.ready) this.initial.reject(error)
    this.problem = error
    this.publish()
  }

  private publish(): void {
    const { epoch, hasOlder, rewindSeq } = this.sync
    // A rewind can leave nothing on screen while older history remains.
    const firstSeq = this.sync.entries[0]?.seqStart ?? (this.sync.cursor?.seq ?? 0) + 1
    const prior = this.window.getSnapshot()
    const isUnchanged = prior?.epoch === epoch && prior?.firstSeq === firstSeq && prior.hasOlder === hasOlder && prior.rewind === rewindSeq
    if (epoch && this.sync.loaded && !isUnchanged) {
      this.window.set({ epoch, firstSeq, hasOlder, ...rewindSeq === undefined ? {} : { rewind: rewindSeq } })
    }
    const revision = this.status.getSnapshot().revision + 1
    this.status.set(this.problem === undefined ? { revision } : { revision, error: this.problem })
  }
}
