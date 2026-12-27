/** One open subscription of the fake backend. */
import type { BackendCalls, Watch, WatchItem, WatchName } from '@openatelier/backend-contract'

/** What a subscription yields first and after every reconnection. */
export type SnapshotOf<Name extends WatchName> =
  ReturnType<BackendCalls[Name]> extends Watch<infer Snapshot, infer _Update> ? Snapshot : never
/** What it yields in between. */
export type UpdateOf<Name extends WatchName> =
  ReturnType<BackendCalls[Name]> extends Watch<infer _Snapshot, infer Update> ? Update : never

/** A subscription as the test holds it: what is sent here, the caller reads. */
export interface FakeWatch<Name extends WatchName> {
  readonly args: Parameters<BackendCalls[Name]>
  /** False once the caller gave it up or it failed. */
  readonly isOpen: boolean
  /** @param value - the state as of now. */
  snapshot(value: SnapshotOf<Name>): void
  /** @param value - one change. */
  update(value: UpdateOf<Name>): void
  /** @param error - what reading rejects with, after what was sent before. */
  fail(error: Error): void
}

/** Holds what was sent until the caller reads it. */
export class WatchChannel<Snapshot, Update> implements Watch<Snapshot, Update> {
  private readonly items: WatchItem<Snapshot, Update>[] = []
  private end: { readonly error?: Error } | undefined
  private isRead = false
  private wake = () => {}

  get isOpen(): boolean {
    return this.end === undefined
  }

  /** @param item - what the caller reads next. Nothing after the end. */
  push(item: WatchItem<Snapshot, Update>): void {
    if (!this.isOpen) return
    this.items.push(item)
    this.wake()
  }

  /** @param error - what reading rejects with. */
  fail(error: Error): void {
    this.end ??= { error }
    this.wake()
  }

  dispose(): void {
    this.items.length = 0
    this.end ??= {}
    this.wake()
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<WatchItem<Snapshot, Update>, void, undefined> {
    if (this.isRead) throw /* plain-error: A mistake in the calling code. */ new Error('A subscription can be read once')
    this.isRead = true
    try {
      for (;;) {
        const item = this.items.shift()
        if (item !== undefined) {
          yield item
          continue
        }
        if (this.end?.error) throw this.end.error
        if (this.end) return
        await new Promise<void>((resolve) => { this.wake = resolve })
      }
    } finally {
      this.dispose()
    }
  }
}
