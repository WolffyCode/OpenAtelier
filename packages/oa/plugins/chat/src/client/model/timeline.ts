/** One agent observation. A page owns its reply until superseded by a new observation or reset. */
import { BackendError, methods } from '@openatelier/contracts-backend'
import type {
  AgentSnapshotPayload, AgentStreamMessage, Backend, FetchAgentTimelinePayload as Page, FetchOptions, Provider,
} from '@openatelier/contracts-backend'
import { project } from './rows.ts'
import type { ChatState } from './types.ts'

type Window = Pick<ChatState, 'rows' | 'cursor' | 'syncing' | 'unsupported'>
type Entry = Page['entries'][number]
const pageOptions = { projection: 'projected', wholeTurns: true, limit: 40 } as const

/** A subscription snapshot precedes every initial read, including a resumed observation. */
export class Timeline {
  private ticket?: FetchOptions
  private buffer = new Map<number, Entry>()
  private epoch?: string
  private position: Window['cursor']
  private rows: Window['rows']
  private agentId: string
  private provider: Provider
  private backend: Backend
  private validateAgent: (agent: AgentSnapshotPayload) => void
  private publish: (window: Window, page?: Page) => void
  private fail: (error: unknown) => void
  private retry = false
  private recheckingTail = false
  private unsupported: string | null = null

  constructor(agentId: string, provider: Provider, backend: Backend, initial: Window,
    validateAgent: (agent: AgentSnapshotPayload) => void,
    publish: (window: Window, page?: Page) => void, fail: (error: unknown) => void) {
    this.agentId = agentId
    this.provider = provider
    this.backend = backend
    this.rows = initial.rows
    this.position = initial.cursor
    this.epoch = initial.cursor?.epoch
    this.validateAgent = validateAgent
    this.publish = publish
    this.fail = fail
  }

  /** Invalidate outstanding replies on release or replacement. */
  clear(): void {
    this.ticket = undefined
    this.buffer.clear()
  }

  /** A rewind may cut through a merged row. The new tail owns all remaining anchors. */
  reset(epoch?: string): void {
    this.clear()
    this.position = null
    this.unsupported = null
    this.epoch = epoch
    this.resume()
  }

  resume(): void {
    this.retry = false
    this.recheckingTail = false
    this.read()
    this.emit()
  }

  append({ event, timestamp, epoch, seq }: AgentStreamMessage['payload']): void {
    if (event.type !== 'timeline') return
    if (epoch === undefined || seq === undefined) {
      this.reset()
      return
    }
    if (this.epoch !== undefined && epoch !== this.epoch) this.reset(epoch)
    this.epoch = epoch
    if (this.position && seq <= this.position.seq) return
    if (this.buffer.has(seq)) return
    if (this.buffer.size >= 256) throw new BackendError('oa:error.overflow')
    this.buffer.set(seq, {
      item: event.item, turnId: event.turnId, turnMetrics: event.turnMetrics, provider: event.provider, timestamp,
      seqStart: seq, seqEnd: seq, sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [],
    })
    if (this.ticket) return
    this.drain()
    if (this.buffer.size) this.read()
    this.emit()
  }

  private drain(): void {
    const cursor = this.position
    if (!cursor) return
    let seq = cursor.seq
    const added: Entry[] = []
    while (this.buffer.has(seq + 1)) {
      added.push(this.buffer.get(++seq)!)
      this.buffer.delete(seq)
    }
    if (!added.length) return
    this.rows = project(this.rows, cursor.epoch, this.visible(added))
    this.position = { epoch: cursor.epoch, seq }
  }

  private visible(entries: Entry[]): Entry[] {
    return entries.filter(({ item }) => {
      if (['user_message', 'assistant_message', 'tool_call', 'reasoning', 'notification', 'error'].includes(item.type)) return true
      this.unsupported = item.type
      return false
    })
  }

  private emit(page?: Page): void {
    this.publish({ rows: this.rows, cursor: this.position, syncing: !!this.ticket, unsupported: this.unsupported }, page)
  }

  private read(): void {
    const options: FetchOptions = this.position
      ? { ...pageOptions, direction: 'after', cursor: this.position }
      : { ...pageOptions, direction: 'tail' }
    this.ticket = options
    void this.fetch(options)
  }

  private async fetch(options: FetchOptions): Promise<void> {
    let page: Page
    try {
      page = await this.backend[methods.fetch](this.agentId, options)
    } catch (error) {
      if (this.ticket === options) this.fail(error)
      return
    }
    if (this.ticket !== options) return
    try { this.accept(options, page) } catch (error) { this.fail(error) }
  }

  private accept(options: FetchOptions, page: Page): void {
    if (page.agentId !== this.agentId || page.entries.some(row => row.provider !== this.provider)) {
      throw new BackendError('oa:error.forbidden')
    }
    if (page.agent) this.validateAgent(page.agent)
    if (page.error) throw new BackendError('oa:error.unavailable')
    const { epoch, endCursor, startCursor } = page
    if (page.hasNewer && !endCursor || endCursor && endCursor.epoch !== epoch) {
      throw new BackendError('oa:error.invalid')
    }
    const after = options.direction === 'after'
    const invalidCursor = after && (page.reset || page.staleCursor || page.gap || epoch !== options.cursor.epoch ||
      page.direction === 'tail' || page.window.maxSeq < options.cursor.seq ||
      (startCursor && startCursor.seq > options.cursor.seq + 1))
    // An in-flight tail can predate the first live delivery. Preserve its buffered rows
    // and allow a single fresh tail for the entire catch-up, including cursor resets.
    const conflictsWithLive = this.buffer.size > 0 && this.epoch !== epoch
    if (invalidCursor || conflictsWithLive) {
      if (this.recheckingTail) throw new BackendError('oa:error.unavailable')
      this.recheckingTail = true
      this.position = null
      this.read()
      this.emit()
      return
    }
    const before = this.position?.seq ?? 0
    const seq = endCursor?.seq ?? before
    if (seq < before || (page.hasNewer && seq === before)) throw new BackendError('oa:error.invalid')
    this.epoch = epoch
    this.position = { epoch, seq }
    const retained = this.rows.filter(row => !page.retirements?.some(
      retirement => retirement.retireFromSeq <= row.seqStart && row.seqStart < retirement.seq))
    this.rows = project(after ? retained : [], epoch, this.visible(page.entries))
    for (const key of this.buffer.keys()) if (key <= seq) this.buffer.delete(key)
    this.drain()
    if (page.hasNewer || this.buffer.size) {
      const stalled = after && this.position.seq === before
      if (stalled && this.retry) throw new BackendError('oa:error.unavailable')
      this.retry = stalled
      this.read()
    } else {
      this.ticket = undefined
      this.recheckingTail = false
    }
    this.emit(page)
  }
}
