/** Buffers pushed values until a reader takes them, so nothing published between subscribing and reading is lost. */
export class UpdateBuffer<T extends object> {
  private readonly items: T[] = []
  private waiting: PromiseWithResolvers<void> | undefined

  /** @returns Values pushed and not yet taken. */
  get size(): number {
    return this.items.length
  }

  /** Drops every value not yet taken. */
  clear(): void {
    this.items.length = 0
  }

  /** @param item Next value in arrival order. */
  push(item: T): void {
    this.items.push(item)
    this.waiting?.resolve()
  }

  /** @param signal Ends the stream quietly.
   * @yields Buffered values, then new ones as they arrive.
   */
  async *drain(signal: AbortSignal): AsyncGenerator<T> {
    const wake = () => { this.waiting?.resolve() }
    signal.addEventListener('abort', wake, { once: true })
    try {
      while (!signal.aborted) {
        const item = this.items.shift()
        if (item) {
          yield item
          continue
        }
        this.waiting = Promise.withResolvers()
        await this.waiting.promise
      }
    } finally {
      signal.removeEventListener('abort', wake)
    }
  }
}
