/** Holds what a subscription brings until its reader takes it. */

/** A bounded queue with one reader. A reader that falls too far behind loses the subscription rather than single items. */
export class ItemBuffer<Item> {
  private items: Item[] = []
  private end: { readonly error?: Error } | undefined
  private wake = () => {}

  /**
   * @param limit - how many items may wait.
   * @param overflow - what reading rejects with once more than that wait.
   */
  constructor(private readonly limit: number, private readonly overflow: () => Error) {}

  /** @param item - what the reader gets next. Nothing after the end. */
  push(item: Item): void {
    if (this.end !== undefined) return
    if (this.items.length >= this.limit) {
      this.items = []
      this.fail(this.overflow())
      return
    }
    this.items.push(item)
    this.wake()
  }

  /** @param error - what reading rejects with after the items that wait. */
  fail(error: Error): void {
    this.end ??= { error }
    this.wake()
  }

  /** Ends the reading; what waits is dropped. */
  finish(): void {
    this.items = []
    this.end ??= {}
    this.wake()
  }

  /** @yields each item in order. */
  async *read(): AsyncGenerator<Item, void, undefined> {
    for (;;) {
      const waiting = this.items
      this.items = []
      yield* waiting
      if (this.items.length > 0) continue
      if (this.end?.error) throw this.end.error
      if (this.end) return
      await new Promise<void>((resolve) => { this.wake = resolve })
    }
  }
}
