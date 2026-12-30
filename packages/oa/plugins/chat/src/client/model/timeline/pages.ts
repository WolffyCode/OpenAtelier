import type { ChatCalls } from '../types.ts'
import { BackendError, methods, remoteError } from '@openatelier/contracts-backend'
import type { Args, FetchAgentTimelinePayload as Page } from '@openatelier/contracts-backend'
import type { LiveItem, TimelineState } from '../types.ts'

type FetchOptions = NonNullable<Args<typeof methods.fetch>[1]>
type Window = Pick<TimelineState, 'pages' | 'live' | 'cursor' | 'syncing' | 'error'>
export const pageOptions = { projection: 'projected', wholeTurns: true, limit: 40 } as const

function covered(page: Page, seq: number) {
  if (page.retirements?.some(item => item.retireFromSeq <= seq && seq <= item.seq)) return true
  return page.entries.some(entry => entry.sourceSeqRanges.length
    ? entry.sourceSeqRanges.some(range => range.startSeq <= seq && seq <= range.endSeq)
    : entry.seqStart <= seq && seq <= entry.seqEnd)
}

/** Epoch names are opaque. Only an unseen one can supersede the current generation. */
export class Timeline {
  private ticket?: FetchOptions
  private buffer = new Map<number, LiveItem>()
  private epoch?: string
  private pendingEpoch?: NonNullable<Window['cursor']>
  private position: Window['cursor']
  private pages: Window['pages']
  private live: Window['live']
  private retry = false
  private recheckingTail = false
  private readonly agentId: string
  private readonly api: ChatCalls
  private readonly publish: (window: Window, page?: Page) => void
  private retryTimer?: ReturnType<typeof setTimeout>
  private error: Window['error'] = null
  private readonly retired: Set<string>
  private readonly rewinds: Map<string, number>

  constructor(agentId: string, api: ChatCalls, initial: Window, retired: Set<string>, rewinds: Map<string, number>,
    publish: (window: Window, page?: Page) => void) {
    this.agentId = agentId
    this.api = api
    this.pages = initial.pages
    this.live = initial.live
    this.position = initial.cursor
    this.epoch = initial.cursor?.epoch
    this.retired = retired
    this.rewinds = rewinds
    this.publish = publish
  }

  clear() {
    clearTimeout(this.retryTimer)
    this.ticket = undefined
    this.buffer.clear()
  }

  predatesRewind(page: Page) {
    return page.window.maxSeq < (this.rewinds.get(page.epoch) ?? 0)
  }

  prepend(page: Page) {
    this.pages = [page, ...this.pages]
    this.live = this.live.filter(({ payload }) => !covered(page, payload.seq!))
    this.emit()
  }

  private start(epoch?: string) {
    if (this.epoch && epoch && epoch !== this.epoch) this.retired.add(this.epoch)
    this.clear()
    this.pages = []
    this.live = []
    this.epoch = epoch
    this.position = null
    this.error = null
    this.retry = this.recheckingTail = false
  }

  reset(epoch?: string) {
    if (epoch && this.retired.has(epoch)) return
    this.start(epoch)
    this.resume()
  }

  /** @param current - Paseo confirmed the cursor of this subscription. Otherwise a read already under way may have missed something. */
  resume(current = false) {
    if (current && (this.ticket || (this.position && !this.buffer.size && !this.pendingEpoch))) return
    const reading = this.read()
    this.emit()
    return reading
  }

  append(message: LiveItem) {
    const { epoch, seq } = message.payload
    if (epoch === undefined || seq === undefined) return this.reset()
    if (this.retired.has(epoch)) return
    if (this.epoch !== undefined && epoch !== this.epoch) {
      if (seq !== 1) {
        // Even a reset may have been read before the latest push from that generation.
        if (this.pendingEpoch?.epoch !== epoch || seq > this.pendingEpoch.seq) this.pendingEpoch = { epoch, seq }
        if (!this.ticket && !this.error) this.resume()
        return
      }
      this.start(epoch)
      this.position = { epoch, seq: 0 }
    }
    this.epoch = epoch
    if (this.position && seq <= this.position.seq || this.buffer.has(seq)) return
    if (message.type === 'agent.timeline.rewind') this.remember(epoch, seq)
    this.buffer.set(seq, message)
    if (!this.position) return
    this.drain()
    if ((this.buffer.size || this.pendingEpoch) && !this.ticket && !this.error) this.read()
    this.emit()
  }

  private remember(epoch: string, seq: number) {
    this.rewinds.set(epoch, Math.max(seq, this.rewinds.get(epoch) ?? 0))
  }

  private drain() {
    const cursor = this.position!
    let seq = cursor.seq
    const added: LiveItem[] = []
    while (this.buffer.has(seq + 1)) {
      const message = this.buffer.get(++seq)!
      // A projected tool can own a later position without advancing the page cursor.
      if (!this.pages.some(page => page.endCursor && page.endCursor.seq < seq && covered(page, seq))) added.push(message)
      this.buffer.delete(seq)
    }
    if (added.length) this.live = [...this.live, ...added]
    this.position = { epoch: cursor.epoch, seq }
    const goal = this.pendingEpoch
    if (goal && (this.retired.has(goal.epoch) || (cursor.epoch === goal.epoch && seq >= goal.seq))) {
      this.pendingEpoch = undefined
    }
  }

  private emit(page?: Page) {
    this.publish({ pages: this.pages, live: this.live, cursor: this.position, syncing: !!this.ticket, error: this.error }, page)
  }

  private read(cursor = this.position) {
    clearTimeout(this.retryTimer)
    const options: FetchOptions = cursor
      ? { ...pageOptions, direction: 'after', cursor }
      : { ...pageOptions, direction: 'tail' }
    this.ticket = options
    return this.fetch(options)
  }

  private async fetch(options: FetchOptions) {
    try {
      const page = await this.api.invoke(methods.fetch, [this.agentId, options])
      if (this.ticket === options) this.accept(options, page)
    } catch (error) {
      if (this.ticket !== options) return
      this.ticket = undefined
      this.error = remoteError(error)
      this.retry = this.recheckingTail = false
      this.retryTimer = setTimeout(() => this.resume(), 1500)
      this.emit()
    }
  }

  private recheck() {
    if (this.recheckingTail) throw new BackendError('oa:error.unavailable')
    this.recheckingTail = true
    // The tail is read without a cursor, but compared with the last confirmed end.
    this.read(null)
    this.emit()
  }

  private finish(page?: Page) {
    this.error = null
    if (page?.hasNewer || this.buffer.size || this.pendingEpoch) {
      if (!page && this.retry) throw new BackendError('oa:error.unavailable')
      this.retry = !page
      this.read()
    } else {
      this.ticket = undefined
      this.recheckingTail = false
    }
    this.emit(page)
  }

  private accept(options: FetchOptions, page: Page) {
    if (page.agentId !== this.agentId) throw new BackendError('oa:error.forbidden')
    if (page.error) throw new Error(page.error)
    const { epoch, endCursor, startCursor, reset } = page
    if (page.hasNewer && !endCursor || endCursor && endCursor.epoch !== epoch) throw new BackendError('oa:error.invalid')
    const after = options.direction === 'after'
    const seq = endCursor?.seq ?? 0
    const before = this.position
    const gap = !!before && !!startCursor && startCursor.seq > before.seq + 1
    if (this.retired.has(epoch)) return this.finish()
    if (after && !reset) {
      if (page.staleCursor) return this.recheck()
      if (epoch !== before?.epoch || seq <= before.seq) return this.finish()
      if (gap || page.gap) return this.recoverGap()
    } else {
      if (this.predatesRewind(page)) return this.recheck()
      if (!before && !reset && this.buffer.size && this.epoch !== epoch) return this.recheck()
      if (!reset && before?.epoch === epoch && seq === before.seq) return this.finish()
    }
    const replace = reset || !before || before.epoch !== epoch || gap || seq < before.seq
    if (this.epoch && this.epoch !== epoch) this.start(epoch)
    this.epoch = epoch
    this.position = { epoch, seq }
    this.pages = replace ? [page] : [...this.pages, page]
    this.live = replace ? [] : this.live.filter(({ payload }) => !covered(page, payload.seq!))
    for (const item of page.retirements ?? []) this.remember(epoch, item.seq)
    for (const key of this.buffer.keys()) if (key <= seq) this.buffer.delete(key)
    this.drain()
    this.finish(page)
  }

  private recoverGap() {
    if (this.retry) throw new BackendError('oa:error.unavailable')
    this.retry = true
    this.read()
    this.emit()
  }
}
