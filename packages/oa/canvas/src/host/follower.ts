/** One follow generation's queue of committed changes. Host only. */
import { Deque } from '@deepseek-ai/dsh-deque'

/** Queue items pushed by the store and read by one stream until it ends or the store closes it. */
export class ChangeFollower<T> {
  private readonly items = new Deque<T>()
  private wake: (() => void) | undefined
  private closed = false

  /**
   * Queue an item for the reader.
   * @param item - the committed change.
   */
  push(item: T): void {
    this.items.pushBack(item)
    this.wake?.()
  }

  /** End the stream once the queued items are read. */
  close(): void {
    this.closed = true
    this.wake?.()
  }

  /**
   * Read items until closed or aborted.
   * @param signal - ends the read.
   * @returns the items in push order.
   */
  async *read(signal: AbortSignal): AsyncIterable<T> {
    while (!signal.aborted) {
      const item = this.items.popFront()
      if (item !== undefined) {
        yield item
        continue
      }
      if (this.closed) return
      await this.wait(signal)
    }
  }

  private wait(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        signal.removeEventListener('abort', finish)
        this.wake = undefined
        resolve()
      }
      this.wake = finish
      signal.addEventListener('abort', finish, { once: true })
    })
  }
}
