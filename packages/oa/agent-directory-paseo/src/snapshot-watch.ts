/** An agent's daemon snapshots for one directory and the global catalog, with every probe recorded as it is observed. */
import { createHash } from 'node:crypto'
import type { Runtime } from '@openatelier/paseo-runtime'
import type { PaseoClient as Client, ProviderSnapshot } from './client.ts'
import type { Guard } from './leases.ts'
import { UpdateBuffer } from './update-buffer.ts'

const updateEvent = 'providers_snapshot_update'

/** A snapshot read or pushed for one scope. A global one names no directory. */
interface Reading {
  readonly cwd?: string | undefined
  readonly entries: readonly ProviderSnapshot[]
  readonly generatedAt: string
}

/** What one scope, global or a directory, last showed. */
interface Observed {
  snapshot: ProviderSnapshot | undefined
  /** When the daemon produced the snapshot. An older one never replaces a newer one. */
  at: number
  loading: boolean
  seen: boolean
}

/** Dependencies of one watch. */
export interface WatchOptions {
  readonly runtime: Runtime<Client>
  /** The reader's request on its connection. Only the connection, not the reader leaving, ends the probes it follows. */
  readonly guard: Guard<Client>
  /** The daemon's identifier of the agent. */
  readonly provider: string
  /** Directory described, or undefined for the global catalog. */
  readonly cwd: string | undefined
  /** Host warning for a cleanup that failed after the reader left. */
  readonly report: (error: unknown) => void
}

/** @param cwd Directory, or undefined for the global catalog.
 * @returns A probe key that names the directory without exposing its path in Host warnings.
 */
export function snapshotKey(cwd: string | undefined): string {
  return 'snapshot:' + createHash('sha256').update(cwd ?? '').digest('hex').slice(0, 16)
}

/**
 * Probes are recorded when an update arrives, not when a reader takes it, so a slow reader cannot hide one. The global
 * catalog is watched too: the daemon refreshes it for diagnostics and other directories. A probe still loading when
 * the reader leaves is followed to its end, or until the connection is replaced.
 */
export class SnapshotWatch {
  private readonly scopes = new Map<string | undefined, Observed>()
  private readonly wake = new UpdateBuffer<object>()
  private listening = false
  private closing = false
  private unsubscribe: () => void = () => {}
  private interest: { release(): Promise<void> } | undefined
  private rechecks = 1
  private enables = 0
  private readonly lost = () => { this.dispose() }
  private readonly left = () => { this.close() }
  private scope: AbortSignal | undefined

  constructor(private readonly options: WatchOptions) {
    for (const cwd of new Set([undefined, options.cwd])) {
      this.scopes.set(cwd, { snapshot: undefined, at: -Infinity, loading: false, seen: false })
    }
  }

  /** The agent's entry for the watched directory, or the global one. */
  get current(): ProviderSnapshot | undefined {
    return this.scopes.get(this.options.cwd)?.snapshot
  }

  /** Counts requests to check the installation and account again: the first view, each explicit refresh and each
   * time the source is enabled. A reader compares it with the count its last check started from.
   */
  get checks(): number {
    return this.rechecks
  }

  /** Counts the times the directory's source was enabled again after this watch first saw it. */
  get enablements(): number {
    return this.enables
  }

  /** Subscribes, then reads both scopes, so no change between the read and the first update is lost. The owner
   * closes the watch even when this fails, so a probe already seen loading is still followed to its end.
   * @param scope Ends the watch for the reader.
   */
  async open(scope: AbortSignal): Promise<void> {
    const { guard } = this.options
    this.listening = true
    // A reader parked on a frame may never ask for the next one, so leaving is noticed here.
    this.scope = scope
    scope.addEventListener('abort', this.left, { once: true })
    this.unsubscribe = guard.use(client => client.subscribe((event) => {
      if (event.type === updateEvent) {
        this.observe(event.payload)
      }
    }))
    // The interest outlives the reader while a probe it saw is loading, so only the connection ends it on its own.
    const interest = guard.use(client => client.observeEvents([updateEvent] satisfies ['providers_snapshot_update'], { signal: guard.lease.lost }))
    this.interest = interest
    await interest.ready
    for (const cwd of this.scopes.keys()) {
      // The read answers for the requested scope. Only updates say which scope they belong to.
      const request = cwd === undefined ? {} : { cwd }
      const snapshot = (await guard.run(client => client.getProvidersSnapshot(request))).take()
      this.observe({ ...snapshot, ...request })
    }
  }

  /** Asks the reader to check the installation and account again. */
  recheck(): void {
    this.rechecks++
    this.notify()
  }

  /** Wakes the reader to show something that changed outside the snapshots, such as the account. */
  notify(): void {
    this.wake.push({})
  }

  /** @param scope Ends the wait.
   * @yields Each time the directory's snapshot changes, a check is requested or the reader is notified.
   */
  changes(scope: AbortSignal): AsyncGenerator<object> {
    return this.wake.drain(scope)
  }

  /** The reader is gone. Listening continues only while a probe it saw start is still loading on this connection. */
  close(): void {
    this.closing = true
    const isProbing = [...this.scopes.values()].some(observed => observed.loading)
    if (!isProbing || this.options.guard.lease.lost.aborted) {
      this.dispose()
      return
    }
    this.options.guard.lease.lost.addEventListener('abort', this.lost, { once: true })
  }

  private observe(payload: Reading): void {
    const observed = this.scopes.get(payload.cwd)
    const at = Date.parse(payload.generatedAt)
    if (!this.listening || !observed || at < observed.at) {
      return
    }
    const { runtime, provider, guard: { lease } } = this.options
    const key = snapshotKey(payload.cwd)
    const snapshot = payload.entries.find(entry => entry.provider === provider)
    const isLoading = snapshot?.status === 'loading'
    if (isLoading && !observed.loading) {
      runtime.recordProbe(key, lease.generation, 'start')
    }
    if (!isLoading && (observed.loading || !observed.seen)) {
      // Without a matching start this is the first stable baseline the runtime waits for after attaching.
      runtime.recordProbe(key, lease.generation, 'finish')
    }
    const isEnabled = snapshot?.enabled === true
    const wasEnabled = observed.snapshot?.enabled === true
    if (payload.cwd === this.options.cwd && observed.seen && isEnabled && !wasEnabled) {
      this.enables++
      this.rechecks++
    }
    Object.assign(observed, { snapshot, at, loading: isLoading, seen: true })
    if (payload.cwd === this.options.cwd) {
      this.wake.push({})
    }
    if (this.closing && !isLoading && ![...this.scopes.values()].some(other => other.loading)) {
      this.dispose()
    }
  }

  private dispose(): void {
    if (!this.listening) {
      return
    }
    this.listening = false
    this.options.guard.lease.lost.removeEventListener('abort', this.lost)
    this.scope?.removeEventListener('abort', this.left)
    this.unsubscribe()
    this.interest?.release().catch(this.options.report)
  }
}
