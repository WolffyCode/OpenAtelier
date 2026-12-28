/** Whole-conversation search counts and navigation without a DOM or component lifetime. */

/** The local selection and coverage must be measured together when a page is prepended. */
export interface RenderedMatches {
  readonly epoch: string
  readonly rewind?: number
  readonly firstSeq: number
  readonly count: number
  /** Zero-based position of the retained local highlight, zero if none. */
  readonly current: number
}

type Hit = { readonly seq: number; readonly count: number }
type Phase = 'idle' | 'searching' | 'complete' | 'partial'

/** One open search bar. The returned signal identifies a single search and its navigation. */
export class FindModel {
  private lifetime = new AbortController()
  private query = ''
  private phase: Phase = 'idle'
  private local: RenderedMatches = { epoch: '', firstSeq: 0, current: 0, count: 0 }
  private hits: readonly Hit[] = []
  private reading: { seq: number; by: 1 | -1 } | undefined

  /** Global one-based counter, current local highlight, and the page to load if crossing a boundary. */
  get view() {
    const { count, current } = this.local
    let before = 0
    if (this.phase !== 'searching') {
      for (const hit of this.hits) {
        if (hit.seq >= this.local.firstSeq) break
        before += hit.count
      }
    }
    const total = before + count
    const position = count ? before + current + 1 : 0
    return {
      query: this.query, phase: this.reading ? 'reading' as const : this.phase,
      target: this.reading?.seq, canMove: total > 0 && !this.reading, current, total, position,
    }
  }

  /**
   * @param query - Literal user text.
   * @param local - Matches found immediately in the rendered conversation.
   * @returns Lifetime for the delayed search and subsequent history reads.
   */
  start(query: string, local: RenderedMatches): AbortSignal {
    this.lifetime.abort()
    this.lifetime = new AbortController()
    this.query = query.trim()
    this.phase = this.query ? 'searching' : 'idle'
    this.hits = []
    this.reading = undefined
    this.local = local
    return this.lifetime.signal
  }

  /** @returns A new search for the same query without moving the current highlight. */
  retry(): AbortSignal {
    return this.start(this.query, this.local)
  }

  /** Stop all work owned by this bar. */
  close(): void {
    this.lifetime.abort()
    this.query = ''
    this.phase = 'idle'
    this.hits = []
    this.reading = undefined
    this.local = { ...this.local, count: 0, current: 0 }
  }

  /**
   * @param signal - Original search signal.
   * @param hits - Cumulative locations received so far, oldest first.
   */
  batch(signal: AbortSignal, hits: readonly Hit[]): void {
    if (signal === this.lifetime.signal && this.phase === 'searching') this.hits = hits
  }

  /**
   * @param signal - Original search signal.
   * @param failed - Keep partial counts after a failure. Only complete results may move automatically.
   */
  finish(signal: AbortSignal, failed = false): void {
    if (signal !== this.lifetime.signal || this.phase !== 'searching') return
    this.phase = failed ? 'partial' : 'complete'
    if (!failed && this.local.count === 0) this.move(-1)
  }

  /**
   * @param local - Re-measured text and its current coverage, including scroll and stream changes.
   * @returns A new search signal only when the history or the window was replaced, not when the window simply grew.
   */
  rendered(local: RenderedMatches): AbortSignal | undefined {
    if (this.phase === 'idle') return undefined
    // A long outage can replace the window by a later one. What it no longer shows was never counted as earlier.
    const isReplaced = local.epoch !== this.local.epoch || local.rewind !== this.local.rewind || local.firstSeq > this.local.firstSeq
    if (isReplaced) return this.start(this.query, local)
    if (!this.reading) this.local = local
    return undefined
  }

  /** @param by - Previous (-1) or next (1). Crossing into earlier history requests a read instead of a scroll. */
  move(by: -1 | 1): void {
    if (this.reading || this.phase === 'idle') return
    const { count, current, firstSeq } = this.local
    const index = current + by
    if (this.phase !== 'searching' && (index < 0 || index >= count)) {
      const target = by === -1 ? this.hits.findLast(hit => hit.seq < firstSeq) : this.hits.find(hit => hit.seq < firstSeq)
      if (target) {
        this.reading = { seq: target.seq, by }
        return
      }
    }
    if (count) this.local = { ...this.local, current: (index + count) % count }
  }

  /**
   * @param signal - Search that requested the page.
   * @param seq - Target position, not an estimated match number.
   * @param local - Rendered result with the old highlight located again, or undefined if reading failed.
   * @returns A new search signal if the timeline was reset while reading.
   */
  arrived(signal: AbortSignal, seq: number, local: RenderedMatches | undefined): AbortSignal | undefined {
    if (signal !== this.lifetime.signal || this.reading?.seq !== seq) return undefined
    const { by } = this.reading
    this.reading = undefined
    if (!local || local.firstSeq > seq) {
      this.phase = 'partial'
      return undefined
    }
    const previous = this.local
    const restart = this.rendered(local)
    if (restart) return restart
    if (by === 1) {
      this.local = { ...local, current: 0 }
    } else if (!previous.count && local.count) {
      this.local = { ...local, current: local.count - 1 }
    } else if (local.current > 0) {
      this.local = { ...local, current: local.current - 1 }
    } else if (this.hits.some(hit => hit.seq < local.firstSeq)) {
      // An estimated hit can disappear once Markdown is rendered. Never select a non-existent highlight.
      this.move(-1)
    }
    return undefined
  }
}
