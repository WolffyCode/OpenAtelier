/** The local host link and the service it reaches must both be online. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { HostBackend, KernelStatus, Watch } from '@openatelier/backend-contract'

/** Only offline carries a diagnostic from the service. A lost watch has to reconnect first. */
export type Connection = { state: 'online' } | { state: 'reconnecting' } | Extract<KernelStatus, { state: 'offline' }>

const initialDelay = 250
const longestDelay = 8_000
const stableAfter = 5_000

interface Subscription<Value> {
  readonly link: ObservableSnapshot<{ state: string }>
  readonly ready: 'connected' | 'online'
  open(): Watch<Value, Value>
  receive(value: Value): void
  interrupted(error?: unknown): void
}

/**
 * Keep one subscription while its transport is available. A snapshot immediately followed by failure still backs off.
 * @param source - Transport signal, watch factory and handlers for complete snapshots and interruptions.
 * @returns Stops listening and cancels both the active watch and any scheduled retry.
 */
export function followWatch<Value>(source: Subscription<Value>): () => void {
  let enabled = false
  let active: Watch<Value, Value> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = initialDelay

  async function read(): Promise<void> {
    retry = undefined
    const started = Date.now()
    let watch: Watch<Value, Value> | undefined
    let failure: unknown
    try {
      watch = source.open()
      active = watch
      for await (const item of watch) {
        if (active !== watch) return
        source.receive(item.value)
      }
    } catch (error) {
      failure = error
    } finally {
      watch?.dispose()
    }
    if (!enabled || active !== watch) return
    active = undefined
    if (Date.now() - started >= stableAfter) delay = initialDelay
    retry = setTimeout(() => { void read() }, delay)
    delay = Math.min(longestDelay, delay * 2)
    source.interrupted(failure)
  }

  function stop(): void {
    enabled = false
    clearTimeout(retry)
    retry = undefined
    const previous = active
    active = undefined
    previous?.dispose()
  }

  function changed(): void {
    const available = source.link.getSnapshot().state === source.ready
    if (enabled === available) return
    if (!available) {
      stop()
      source.interrupted()
      return
    }
    enabled = true
    delay = initialDelay
    void read()
  }

  const unsubscribe = source.link.subscribe(changed)
  changed()
  return () => {
    unsubscribe()
    stop()
  }
}

/**
 * @param local - Local host status supplied by the window.
 * @param kernel - Kernel methods on the same host.
 * @returns The combined signal and its window-scoped disposer.
 */
export function watchConnection(local: ObservableSnapshot<{ state: string }>, kernel: Pick<HostBackend['kernel'], 'watch'>) {
  const status = createSnapshotStore<Connection>({ state: 'reconnecting' })
  const dispose = followWatch<KernelStatus>({
    link: local,
    ready: 'connected',
    open: () => kernel.watch(),
    receive(value) {
      if (value.state === 'offline') status.set(value)
      else if (value.state === 'online') status.set({ state: 'online' })
      else status.set({ state: 'reconnecting' })
    },
    interrupted() {
      status.set({ state: 'reconnecting' })
    },
  })
  return { status, dispose }
}
