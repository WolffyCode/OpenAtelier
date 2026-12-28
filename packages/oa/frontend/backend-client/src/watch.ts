/** Single-reader timeline queue with bounded retention. */
import { BackendError, timelineFrame, type TimelineItem, type TimelineWatch } from '@openatelier/contracts-backend'

type Entry = { item: TimelineItem; bytes: number }
type Read = IteratorResult<TimelineItem>

/** The connection owns remote closure. Iteration and release share the same terminal state. */
export class Observation implements TimelineWatch, AsyncIterator<TimelineItem> {
  private readonly id: string
  private readonly agentId: string
  private readonly close: () => void
  private readonly queue: Entry[] = []
  private bytes = 0
  private pending?: PromiseWithResolvers<Read>
  private ended = false
  private error?: BackendError
  private snapshot = false
  private reading = false

  constructor(id: string, agentId: string, close: () => void) {
    this.id = id
    this.agentId = agentId
    this.close = close
  }

  push(item: TimelineItem, bytes: number) {
    if (this.ended) return
    if (item.kind === 'oa:snapshot') this.snapshot = true
    else if (!this.snapshot || item.kind !== 'oa:update') throw new BackendError('oa:error.invalid')
    timelineFrame(this.id, this.agentId, item)
    if (this.pending) {
      this.pending.resolve({ done: false, value: item })
      this.pending = undefined
    } else if (this.queue.length >= 256 || this.bytes + bytes > 4 * 1024 * 1024) {
      this.end(new BackendError('oa:error.overflow'))
      this.close()
    } else {
      this.queue.push({ item, bytes })
      this.bytes += bytes
    }
  }

  end(error?: BackendError) {
    if (this.ended) return
    this.ended = true
    this.error = error
    if (error) {
      this.clear()
      this.pending?.reject(error)
    } else {
      this.pending?.resolve({ done: true, value: undefined })
    }
    this.pending = undefined
  }

  private clear() {
    this.queue.length = 0
    this.bytes = 0
  }

  async release() {
    this.clear()
    if (!this.ended) {
      this.end()
      this.close()
    }
  }

  [Symbol.asyncIterator]() {
    if (this.reading) throw new BackendError('oa:error.conflict')
    this.reading = true
    return this
  }

  async next(): Promise<Read> {
    if (this.pending) throw new BackendError('oa:error.conflict')
    const entry = this.queue.shift()
    if (entry) {
      this.bytes -= entry.bytes
      return { done: false, value: entry.item }
    }
    if (this.error) throw this.error
    if (this.ended) return { done: true, value: undefined }
    this.pending = Promise.withResolvers<Read>()
    return this.pending.promise
  }

  async return(): Promise<Read> {
    await this.release()
    return { done: true, value: undefined }
  }
}
