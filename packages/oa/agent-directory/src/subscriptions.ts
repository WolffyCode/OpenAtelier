/** One provider iteration per query and registration, shared across all current readers. */
import { isDeepStrictEqual } from 'node:util'
import type { Change } from '@openatelier/agent-contracts/public'
import { failure } from './failures.ts'

/** A caller may stop waiting without revoking another reader or an accepted write. */
export async function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const cancelled = Promise.withResolvers<never>()
  const abort = (): void => { cancelled.reject(failure(signal.reason instanceof Error && signal.reason.name === 'TimeoutError' ? 'timeout' : 'cancelled')) }
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  try {
    return await Promise.race([cancelled.promise, promise])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

/** Each subscriber recomputes its filtered view after a committed change. */
export class Changes {
  private readonly readers = new Set<() => void>()

  async until(ready: () => boolean, signal: AbortSignal): Promise<void> {
    if (ready()) return
    const pending = Promise.withResolvers<undefined>()
    const wake = (): void => { if (ready()) pending.resolve(undefined) }
    this.readers.add(wake)
    try { await waitFor(pending.promise, signal) }
    finally { this.readers.delete(wake) }
  }

  publish(): void {
    for (const wake of this.readers) wake()
  }

  async *follow<T, K>(read: () => readonly T[], key: (entry: T) => K, signal: AbortSignal): AsyncIterable<Change<T, K>> {
    let changed = Promise.withResolvers<undefined>()
    const wake = (): void => { changed.resolve(undefined) }
    this.readers.add(wake)
    signal.addEventListener('abort', wake, { once: true })
    try {
      let previous: Map<string, T> | undefined
      while (!signal.aborted) {
        const entries = read()
        const next = new Map(entries.map(entry => [JSON.stringify(key(entry)), entry]))
        if (!previous) yield { kind: 'baseline', entries }
        else {
          for (const [id, entry] of previous) {
            if (!next.has(id)) yield { kind: 'remove', key: key(entry) }
          }
          for (const [id, entry] of next) {
            if (!isDeepStrictEqual(previous.get(id), entry)) yield { kind: 'upsert', entry }
          }
        }
        previous = next
        await changed.promise
        changed = Promise.withResolvers<undefined>()
      }
    } finally {
      this.readers.delete(wake)
      signal.removeEventListener('abort', wake)
    }
  }
}

/** Subscriptions retain the source only until the final consumer releases it. */
export class SharedFeed<T> {
  private readonly streams = new Map<T, AbortController>()
  private readers = 0
  readonly changes = new Changes()

  constructor(private readonly timeoutMs: number, private readonly timeout: (source: T) => void,
    private readonly start: (source: T, signal: AbortSignal, ready: () => void) => Promise<void>,
    private readonly end: (source: T, error?: unknown) => void) {}

  get active(): boolean { return this.readers > 0 }

  attach(source: T): void {
    if (!this.readers || this.streams.has(source)) return
    const lifetime = new AbortController()
    this.streams.set(source, lifetime)
    const timer = setTimeout(() => { this.timeout(source) }, this.timeoutMs)
    const ready = (): void => { clearTimeout(timer) }
    lifetime.signal.addEventListener('abort', ready, { once: true })
    const finish = (error?: unknown): void => {
      ready()
      if (this.streams.get(source) !== lifetime) return
      this.streams.delete(source)
      this.end(source, error)
    }
    void this.start(source, lifetime.signal, ready).then(() => { finish() }, finish)
  }

  /** Request a fresh baseline without notifying active readers of a disconnection. */
  restart(source: T): void {
    this.streams.get(source)?.abort()
    this.streams.delete(source)
    this.attach(source)
  }

  detach(source: T): void {
    this.streams.get(source)?.abort()
    this.streams.delete(source)
    this.end(source)
  }

  retain(sources: Iterable<T>, signal: AbortSignal): () => void {
    if (signal.aborted) throw failure('cancelled')
    this.readers++
    for (const source of sources) this.attach(source)
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      signal.removeEventListener('abort', release)
      if (--this.readers) return
      for (const controller of this.streams.values()) controller.abort()
      this.streams.clear()
    }
    signal.addEventListener('abort', release, { once: true })
    return release
  }
}
