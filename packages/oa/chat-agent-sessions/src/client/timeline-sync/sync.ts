/** Forward synchronization for one viewed conversation. The caller owns transport and retries. */
import type {
  AgentStreamMessage, FetchAgentTimelineCursor as Cursor, FetchAgentTimelineOptions, FetchAgentTimelinePayload as Page,
  BackendCalls, SessionOutboundMessage, WatchItem,
} from '@openatelier/backend-contract'

type Entry = Page['entries'][number]
type Snapshot = Extract<SessionOutboundMessage, { type: 'agent.timeline.set_subscription.response' }>['payload']
type Rewind = Extract<SessionOutboundMessage, { type: 'agent.timeline.rewind' }>['payload']

const pageOptions = { limit: 40, projection: 'projected', wholeTurns: true } as const satisfies FetchAgentTimelineOptions
type Read = typeof pageOptions & ({ direction: 'tail' } | { direction: 'after'; cursor: Cursor })
const promptPageSize = 200
type OlderRead = FetchAgentTimelineOptions & { direction: 'before'; cursor: Cursor }
type Retirement = NonNullable<Page['retirements']>[number]
type Reason = 'resume' | 'gap' | 'replacement'

interface Pending {
  readonly read: Read
  readonly reason: Reason
  readonly startedAt: Cursor | undefined
  /** The gap known when the read was issued. */
  readonly missed: Cursor | undefined
  readonly failed: boolean
}

function covers(entry: Entry, seq: number): boolean {
  if (entry.sourceSeqRanges.length === 0) return entry.seqStart <= seq && seq <= entry.seqEnd
  return entry.sourceSeqRanges.some(range => range.startSeq <= seq && seq <= range.endSeq)
}

/**
 * A projection can span a prompt without owning it, or include a tool update beyond this page's cursor.
 * @param held - Existing projected history and live fragments in anchor order.
 * @param incoming - Page of the same epoch, also in anchor order.
 * @returns A single row for each covered source position, not counting gaps between its ranges.
 */
export function reconcile(held: Entry[], incoming: Entry[]): Entry[] {
  if (held.length === 0) return [...incoming]
  if (incoming.length === 0) return held
  const first = held[0]?.seqStart ?? Infinity
  const from = incoming[0]?.seqStart ?? Infinity
  const to = incoming.reduce((end, entry) => Math.max(end, entry.seqEnd), 0)
  if (to < first) return [...incoming, ...held]
  const reaching = incoming.filter(entry => entry.seqEnd >= first)
  const remaining = held.filter(row => row.seqEnd < from || row.seqStart > to ||
    !reaching.some(entry => entry.seqEnd >= row.seqEnd && covers(entry, row.seqStart)))
  const overlapping = remaining.filter(row => row.seqEnd >= from && row.seqStart <= to)
  const additions = incoming.filter(entry => !overlapping.some(row => row.seqEnd > entry.seqEnd && covers(row, entry.seqStart)))
  return [...remaining, ...additions].sort((left, right) => left.seqStart - right.seqStart)
}

/** A returned read is both the fetch options and the ticket for accepting its answer. */
export class TimelineSync {
  private rows: Entry[] = []
  private pending: Pending | undefined
  private first: Cursor | undefined
  private backwards: { read: OlderRead; retirements: Retirement[] } | undefined
  /** Zero marks a confirmed empty history; no position means the first read is still outstanding. */
  private position: Cursor | undefined
  private overlayEpoch: string | undefined
  private latestRewind: Cursor | undefined
  private missed: Cursor | undefined

  /** @param agentId - Conversation within the host that owns the subscription. */
  constructor(private readonly agentId: string) {}

  /** Contiguous coverage for subscription freshness checks, absent on first open and after an empty tail. */
  get cursor(): Cursor | undefined {
    if (this.position?.seq === 0) return undefined
    return this.position
  }

  /** Epoch of the rows, including live delivery before the initial tail. */
  get epoch(): string | undefined {
    return this.position?.epoch ?? this.overlayEpoch
  }

  /** Whether a page has arrived, rather than live rows alone. */
  get loaded(): boolean {
    return this.position !== undefined
  }

  /** Whether another contiguous page is available before this window. */
  get hasOlder(): boolean {
    return this.first !== undefined
  }

  /**
   * @param jump - Use a larger page when navigating to an unloaded prompt instead of scrolling.
   * @returns One independent read before the oldest page, unless exhausted or already fetching.
   */
  older(jump = false): OlderRead | undefined {
    if (!this.first || this.backwards) return undefined
    const limit = jump ? promptPageSize : pageOptions.limit
    const read: OlderRead = { ...pageOptions, direction: 'before', cursor: this.first, limit }
    this.backwards = { read, retirements: [] }
    return read
  }

  /**
   * @param read - Original older-page ticket.
   * @param page - Page returned by the host.
   * @returns Whether the page joined the window. A stale cursor requests a replacement instead.
   */
  acceptOlder(read: OlderRead, page: Page): boolean {
    if (this.backwards?.read !== read || page.agentId !== this.agentId) return false
    const { retirements } = this.backwards
    this.backwards = undefined
    if (page.error) throw /* plain-error: The feed reports the page error verbatim. */ new Error(page.error)
    if (page.reset || page.staleCursor || page.epoch !== read.cursor.epoch) {
      this.replace()
      return false
    }
    if (!page.startCursor || !page.endCursor) {
      this.first = undefined
      return false
    }
    // Whole turns can extend through the retired interval up to the next surviving anchor.
    if (page.endCursor.seq < read.cursor.seq - 1) return false
    for (const retirement of page.retirements ?? []) {
      // An old rewind met while scrolling back changes nothing that is on screen or found already.
      if (retirement.seq > (this.position?.seq ?? 0)) this.noteRewind(page.epoch, retirement.seq)
      this.retire(retirement)
    }
    const older = page.entries.filter(row => row.seqStart < read.cursor.seq && !retirements.some(retirement =>
      retirement.seq > page.window.maxSeq && row.seqStart >= retirement.retireFromSeq && row.seqStart < retirement.seq,
    ))
    this.rows = reconcile(this.rows, older)
    this.first = page.hasOlder ? page.startCursor : undefined
    return true
  }

  /** A stale older page can require a new tail rather than a prepend. */
  get replacement(): Read | undefined {
    if (this.pending?.reason === 'replacement') return this.pending.read
    return undefined
  }

  /** @returns A fresh tail ticket invalidating any previous window reads. */
  replace(): Read {
    this.backwards = undefined
    return this.begin('replacement', undefined)
  }

  /** The rewind position invalidates search results even when the first visible anchor stays put. */
  get rewindSeq(): number | undefined {
    if (this.latestRewind?.epoch === this.epoch) return this.latestRewind?.seq
    return undefined
  }

  /** @param read - The original ticket.
   * @returns Whether the response still belongs to this view.
   */
  owns(read: Read | OlderRead): boolean {
    return this.pending?.read === read || this.backwards?.read === read
  }

  /** Projected history and live source rows in anchor order. Local sends do not count toward coverage. */
  get entries(): readonly Entry[] {
    return this.rows
  }

  /**
   * Open initially or after a failed subscription. An in-place reconnection delivers another snapshot instead.
   * @param timeline - The host's timeline methods.
   * @returns A subscription for the caller to consume and dispose.
   */
  open(timeline: { watch: BackendCalls['timeline.watch'] }): ReturnType<BackendCalls['timeline.watch']> {
    const cursor = this.cursor
    if (!cursor) return timeline.watch([this.agentId])
    return timeline.watch([this.agentId], { cursors: { [this.agentId]: cursor } })
  }

  /**
   * @param item - A timeline subscription snapshot (including reconnections) or a live update.
   * @returns A fetch to issue once, or undefined when no new read is needed.
   */
  watch(item: WatchItem<Snapshot, SessionOutboundMessage>): Read | undefined {
    if (item.kind === 'snapshot') {
      if (!item.value.agentIds.includes(this.agentId)) return undefined
      // A snapshot starts a new subscription lifetime, even if the cursor did not move.
      const replacing = this.pending?.reason === 'replacement'
      this.pending = undefined
      if (replacing) return this.begin('replacement', undefined)
      if (this.missed) return this.begin('gap', this.position)
      if (this.cursor && item.value.timelines?.[this.agentId] === 'current') return undefined
      return this.begin('resume', this.cursor)
    }
    const message = item.value
    if (message.type === 'agent_stream' && message.payload.agentId === this.agentId) return this.stream(message.payload)
    if (message.type === 'agent.timeline.rewind' && message.payload.agentId === this.agentId) return this.rewind(message.payload)
    if (message.type === 'agent.timeline.replacement' && message.payload.agentId === this.agentId) {
      return this.replace()
    }
    return undefined
  }

  /**
   * @param read - The failed ticket. The caller reports the transport error.
   * @returns Whether this attempt still owns the read.
   */
  fail(read: Read | OlderRead): boolean {
    if (this.backwards?.read === read) {
      this.backwards = undefined
      return true
    }
    if (this.pending?.read !== read) return false
    this.pending = { ...this.pending, failed: true }
    return true
  }

  /** @returns A fresh ticket for the failed read, advanced past any rows applied in the meantime. */
  retry(): Read | undefined {
    if (!this.pending?.failed) return undefined
    const { reason, read } = this.pending
    if (read.direction === 'tail') return this.begin(reason, undefined)
    return this.begin(reason, this.cursor ?? read.cursor)
  }

  /**
   * @param payload - One stream update. Turn and permission events have no history position.
   * @returns A single recovery read if this event exposes a gap.
   */
  private stream(payload: AgentStreamMessage['payload']): Read | undefined {
    const { epoch, seq, event, timestamp } = payload
    if (event.type !== 'timeline' || epoch === undefined || seq === undefined) return undefined
    const row: Entry = {
      provider: event.provider, item: event.item, turnId: event.turnId, turnMetrics: event.turnMetrics, timestamp,
      seqStart: seq, seqEnd: seq, sourceSeqRanges: [{ startSeq: seq, endSeq: seq }], collapsed: [],
    }
    const current = this.position
    if (!current) {
      if (this.overlayEpoch !== epoch) this.rows = []
      this.overlayEpoch = epoch
      if (seq > (this.rows.at(-1)?.seqEnd ?? 0)) this.rows.push(row)
      return undefined
    }
    if (current.epoch !== epoch && seq === 1) {
      this.pending = undefined
      this.missed = undefined
      this.first = undefined
      this.backwards = undefined
      this.rows = [row]
      this.position = { epoch, seq }
      return undefined
    }
    if (current.epoch !== epoch || seq > current.seq + 1) return this.noteGap({ epoch, seq })
    if (seq <= current.seq) return undefined
    this.position = { epoch, seq }
    // A first page overtaken by live delivery can leave visible rows ahead of coverage.
    if (this.missed || this.pending?.reason === 'gap') this.rows = reconcile(this.rows, [row])
    else this.rows.push(row)
    return undefined
  }

  /**
   * @param rewind - A sequenced retirement, not a replacement of the epoch.
   * @returns An after read when a missing interval precedes the retirement.
   */
  private rewind(rewind: Rewind): Read | undefined {
    const { epoch, seq } = rewind
    const current = this.position
    if (current?.epoch === epoch && seq <= current.seq) return undefined
    this.noteRewind(epoch, seq)
    // The page being read may predate a rewind of the epoch it brings.
    if (current && (current.epoch !== epoch || seq > current.seq + 1)) return this.noteGap({ epoch, seq })
    if (current || this.overlayEpoch === epoch) this.retire(rewind)
    if (current) this.position = { epoch, seq }
    return undefined
  }

  /**
   * @param read - Original ticket returned by this instance, not a copy of the fetch options.
   * @param page - Result of the matching timeline fetch.
   * @returns The next required read. Obsolete answers cannot commit or start more work.
   */
  accept(read: Read, page: Page): Read | undefined {
    if (this.pending?.read !== read || this.pending.failed || page.agentId !== this.agentId) return undefined
    if (page.error || (page.hasNewer && !page.endCursor)) {
      this.fail(read)
      throw /* plain-error: The caller reports the failed page and offers a targeted retry. */ new Error(page.error || 'Missing timeline end cursor')
    }
    const { reason, startedAt, missed } = this.pending
    this.pending = undefined
    const rewind = this.latestRewind
    if (page.direction === 'tail' && rewind?.epoch === page.epoch && page.window.maxSeq < rewind.seq) {
      return this.begin(reason, undefined)
    }
    for (const retirement of page.retirements ?? []) this.noteRewind(page.epoch, retirement.seq)
    // Resume may skip a backlog. A witnessed gap on an open timeline must instead be filled page by page.
    const canSkipBacklog = (reason === 'resume' && !this.missed) || !this.cursor
    if (read.direction === 'after' && page.hasNewer && !page.reset && canSkipBacklog) {
      return this.begin('resume', undefined)
    }
    const current = this.position
    const start = page.startCursor?.seq
    const end = page.endCursor?.seq
    const separateTail = page.direction === 'tail' && current && (
      current.epoch !== page.epoch || page.window.maxSeq < current.seq ||
      (page.window.maxSeq > current.seq && (start === undefined || start > current.seq + 1))
    )
    const replace = page.reset || reason === 'replacement' || !current || separateTail
    if (replace) {
      const sameEpoch = (current?.epoch ?? this.overlayEpoch) === page.epoch
      const boundary = Math.max(startedAt?.seq ?? 0, end ?? 0)
      const newer = sameEpoch ? this.rows.filter(row => row.seqStart > boundary) : []
      this.first = page.hasOlder ? page.startCursor ?? undefined : undefined
      this.backwards = undefined
      this.rows = reconcile(newer, page.entries)
      this.position = { epoch: page.epoch, seq: end ?? 0 }
      this.overlayEpoch = undefined
      // Within an epoch a reset means that rows were lost. A new epoch's live rows still have to be read.
      const isShortened = page.reset && startedAt?.epoch === page.epoch
      if (isShortened || this.missed?.epoch !== page.epoch) this.missed = undefined
      const last = newer.at(-1)
      if (last) return this.noteGap({ epoch: page.epoch, seq: last.seqEnd })
    } else if (current.epoch === page.epoch && end !== undefined && end > current.seq) {
      if (start === undefined || start > current.seq + 1) return this.noteGap({ epoch: page.epoch, seq: end })
      for (const retirement of page.retirements ?? []) this.retire(retirement)
      this.rows = reconcile(this.rows, page.entries.filter(row => row.seqEnd > current.seq))
      this.position = { epoch: page.epoch, seq: end }
    }
    const applied = this.position
    if (applied && this.missed?.epoch === applied.epoch && this.missed.seq <= applied.seq) this.missed = undefined
    // The host still knows this epoch, so a gap of another one that prompted the read came late from an earlier epoch.
    if (this.missed && this.missed === missed && this.missed.epoch !== applied?.epoch) this.missed = undefined
    if (page.hasNewer || this.missed) return this.begin('gap', applied)
    return undefined
  }

  private noteRewind(epoch: string, seq: number): void {
    if (this.latestRewind?.epoch === epoch && this.latestRewind.seq >= seq) return
    this.latestRewind = { epoch, seq }
  }

  private retire({ retireFromSeq, seq }: Retirement): void {
    this.backwards?.retirements.push({ retireFromSeq, seq })
    this.rows = this.rows.filter(row => row.seqStart < retireFromSeq || row.seqStart >= seq)
  }

  private noteGap(cursor: Cursor): Read | undefined {
    if (this.missed?.epoch !== cursor.epoch || this.missed.seq < cursor.seq) this.missed = cursor
    if (this.pending) return undefined
    return this.begin('gap', this.position)
  }

  private begin(reason: Reason, cursor: Cursor | undefined): Read {
    const read: Read = cursor === undefined
      ? { ...pageOptions, direction: 'tail' }
      : { ...pageOptions, direction: 'after', cursor }
    this.pending = { read, reason, startedAt: this.position, missed: this.missed, failed: false }
    return read
  }
}
