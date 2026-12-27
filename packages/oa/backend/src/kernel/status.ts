/** In-memory notifications; slow observers receive the changes in publication order. */
import { EventEmitter, on } from 'node:events'

/** One immediate value and all subsequent notifications until cancelled or closed. */
export class Status<T> {
  private readonly events = new EventEmitter()
  private closed = false
  value: T

  constructor(initial: T) {
    this.value = initial
  }

  publish(value: T): void {
    this.value = value
    this.events.emit('change', value)
  }

  close(): void {
    this.closed = true
    this.events.emit('close')
  }

  async *observe(signal: AbortSignal): AsyncGenerator<T> {
    if (signal.aborted) return
    if (this.closed) {
      yield this.value
      return
    }
    const changes = on(this.events, 'change', { signal, close: ['close'] })
    try {
      yield this.value
      for await (const [value] of changes) yield value as T
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ABORT_ERR') throw error
    } finally {
      await changes.return?.()
    }
  }
}
