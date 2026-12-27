/** Read-only history of one provider-owned child. Updates come from the window's task subscription. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  FetchAgentTimelineCursor as Cursor, FetchAgentTimelinePayload, HostBackend, ProviderSubagentListPayload,
  ProviderSubagentTimelinePayload as Page, SessionOutboundMessage,
} from '@openatelier/backend-contract'
import { shownReason } from '../errors.ts'
import { TimelineFold, type TimelineRow } from '../timeline-sync/fold.ts'
import { reconcile } from '../timeline-sync/sync.ts'
import { TurnLog } from '../timeline-sync/turns.ts'
import type { HistoryWindow } from '../timeline-sync/feed.ts'

/** The CLI's own status and identity. */
export type Child = ProviderSubagentListPayload['subagents'][number]
type Update = Extract<SessionOutboundMessage, { type: 'agent.provider_subagents.update' }>['payload']
type ChildRow = Extract<Update, { kind: 'timeline' }>
type Entry = FetchAgentTimelinePayload['entries'][number]
const limit = 40

/**
 * @param error - Rejected request or subscription error.
 * @returns Only the provider's display-safe message.
 */
export function taskError(error: unknown): string {
  if (error instanceof Error) return shownReason(error)
  return shownReason({ message: String(error) })
}

/** The child has no send path and no per-child subscription. Every page belongs to the same turn. */
export class TaskFeed {
  private readonly fold = new TimelineFold()
  private entries: Entry[] = []
  private first: Cursor | undefined
  private end: Cursor | undefined
  private closed = false
  private forwardError: string | undefined
  private olderError: string | undefined
  private pending: Promise<boolean> = Promise.resolve(true)
  /** A fresh descriptor, not the state of a parent tool, decides the outcome. */
  readonly turns = new TurnLog()
  /** The last successful window remains visible on a failed read. */
  readonly status = createSnapshotStore<{ revision: number; error?: string }>({ revision: 0 })
  /** Child searches need to know whether more pages exist. */
  readonly window = createSnapshotStore<HistoryWindow | undefined>(undefined)

  /**
   * @param tasks - Host's provider history method.
   * @param task - Descriptor of the selected child.
   */
  constructor(private readonly tasks: Pick<HostBackend['tasks'], 'subagentTimeline'>, public task: Child) {}

  /** Display rows shared with the conversation journal. */
  get rows(): readonly TimelineRow[] {
    if (!this.end) return []
    return this.fold.foldRows(this.end.epoch, this.entries, true)
  }

  /** @param task - The latest descriptor, including the terminal status. */
  update(task: Child): void {
    this.task = task
    this.status.set({ ...this.status.getSnapshot(), revision: this.status.getSnapshot().revision + 1 })
  }

  /** @returns Whether the first tail or the suffix missed during disconnection was read. */
  resume(): Promise<boolean> {
    return this.enqueue(async () => this.read(this.end ? 'after' : 'tail'))
  }

  /** @returns Whether the previous page could be prepended. */
  older(): Promise<boolean> {
    return this.enqueue(async () => {
      if (!this.first) return false
      return this.read('before')
    }, true)
  }

  /**
   * @param row - A live item addressed to this task.
   * @returns Whether its source position is now covered.
   */
  receive(row: ChildRow): Promise<boolean> {
    return this.enqueue(async () => {
      if (row.epoch !== this.end?.epoch) await this.read('tail')
      else if (row.seq > this.end.seq + 1) await this.read('after')
      if (this.closed || this.end?.epoch !== row.epoch) return false
      if (row.seq <= this.end.seq) return true
      if (row.seq !== this.end.seq + 1) return false
      const { seq, provider, timestamp, item } = row
      this.entries.push({
        provider, timestamp, item, seqStart: seq, seqEnd: seq, sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [],
      })
      this.end = { epoch: row.epoch, seq }
      this.publish()
      return true
    })
  }

  /** Stop accepting late answers when the child closes. */
  dispose(): void {
    this.closed = true
  }

  private enqueue(run: () => Promise<boolean>, older = false): Promise<boolean> {
    this.pending = this.pending.then(() => {
      if (this.closed) return false
      return run()
    }).catch((error: unknown) => {
      if (this.closed) return false
      if (older) this.olderError = taskError(error)
      else this.forwardError = taskError(error)
      this.publish()
      return false
    })
    return this.pending
  }

  private async read(direction: Page['direction']): Promise<boolean> {
    const { parentAgentId, id } = this.task
    let cursor = direction === 'before' ? this.first : this.end
    if (direction === 'tail') cursor = undefined
    const page = await this.tasks.subagentTimeline(parentAgentId, id, { direction, limit, ...cursor ? { cursor } : {} })
    if (this.closed) return false
    if (page.error) throw /* plain-error: The task feed shows the sanitized server message. */ new Error(page.error)
    if (cursor && (page.epoch !== cursor.epoch || page.reset || page.staleCursor || page.gap)) return this.read('tail')
    const provider = page.provider ?? this.task.provider
    const entries: Entry[] = page.rows.map((row) => {
      const seqStart = row.seqStart ?? row.seq
      const seqEnd = row.seqEnd ?? row.seq
      return {
        provider, item: row.item, timestamp: row.timestamp, seqStart, seqEnd, collapsed: [],
        sourceSeqRanges: row.sourceSeqRanges ?? [{ startSeq: seqStart, endSeq: seqEnd }],
      }
    })
    if (direction === 'after' && page.hasNewer && (!page.endCursor || page.endCursor.seq <= (cursor?.seq ?? 0))) {
      throw /* plain-error: A continuation must advance, otherwise the feed would loop. */ new Error('Missing task history cursor')
    }
    this.entries = direction === 'tail' ? entries : reconcile(this.entries, entries)
    if (direction !== 'after') this.first = page.hasOlder ? page.startCursor ?? undefined : undefined
    if (direction === 'tail') this.end = page.endCursor ?? { epoch: page.epoch, seq: 0 }
    if (direction === 'after' && page.endCursor) this.end = page.endCursor
    if (direction !== 'after') this.olderError = undefined
    if (direction === 'tail' || (direction === 'after' && !page.hasNewer)) this.forwardError = undefined
    this.publish()
    if (direction === 'after' && page.hasNewer) return this.read('after')
    return direction !== 'before' || (page.startCursor?.seq ?? Infinity) < (cursor?.seq ?? 0)
  }

  private publish(): void {
    if (this.end) {
      const firstSeq = this.entries[0]?.seqStart ?? this.end.seq + 1
      this.window.set({ epoch: this.end.epoch, firstSeq, hasOlder: this.first !== undefined })
    }
    const revision = this.status.getSnapshot().revision + 1
    const error = this.forwardError ?? this.olderError
    this.status.set(error === undefined ? { revision } : { revision, error })
  }
}
