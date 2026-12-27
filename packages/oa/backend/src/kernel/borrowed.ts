/** 旧转接用，跟它一起删（刀 7）。 */
import type { KernelStatus } from '@openatelier/backend-contract'
import type { Kernel, KernelConnection } from './contract.ts'
import { Offline } from './runtime.ts'
import { Status } from './status.ts'

type Health =
  | { state: 'starting' }
  | { state: 'online'; generation: number }
  | { state: 'offline'; reason: 'connection' | 'identity' | 'disconnect' }

/** The shared client remains application-owned, even after the last borrower releases it. */
export interface Lease<Client> {
  readonly generation: number
  readonly serverId: string
  readonly connectedAt: number
  readonly client: Client
  readonly lost: AbortSignal
  release(): void
}

/** Only the old directory consumes these four members. */
export interface Runtime<Client> {
  readonly installationId: string
  readonly health: Health
  acquire(signal: AbortSignal): Promise<Lease<Client>>
  observe(signal: AbortSignal): AsyncIterable<Health>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Temporary access for the directory only. Removed at cut 7. */
    oaBorrowedKernel: ReturnType<typeof borrow>['port']
  }
}

/**
 * A transport drop ends a lease, even if the shared client can repair it.
 * @param kernel The application connection, never owned by a borrower.
 * @param installationId Stable local Host id.
 * @returns The directory port and the synchronous status listener that invalidates leases.
 */
export function borrow(kernel: Pick<Kernel, 'connect' | 'process'> & { frozen: boolean }, installationId: string) {
  const health = new Status<Health>({ state: 'starting' })
  let generation = 0
  let online: { lost: AbortController; connectedAt: number } | undefined
  function changed(status: KernelStatus): void {
    if (status.state === 'online') {
      if (online) return
      online = { lost: new AbortController(), connectedAt: Date.now() }
      health.publish({ state: 'online', generation: ++generation })
      return
    }
    online?.lost.abort()
    online = undefined
    if (status.state === 'starting') {
      if (health.value.state !== 'starting') health.publish(status)
    } else if (status.state === 'reconnecting') {
      health.publish({ state: 'offline', reason: 'disconnect' })
    } else {
      health.publish({ state: 'offline', reason: status.reason === 'identity' ? 'identity' : 'connection' })
    }
  }
  function setFrozen(frozen: boolean) {
    kernel.frozen = frozen
    if (!frozen && online) health.publish(health.value)
  }
  const accepting = () => !kernel.frozen
  const port: Runtime<KernelConnection['client']> & Pick<Kernel, 'process'> = {
    installationId,
    get health() { return health.value },
    get process() { return kernel.process },
    // Only cancellation ends observation. The directory reacquires immediately when the stream ends.
    async *observe(signal: AbortSignal) {
      let last: Health | undefined
      for await (const value of health.observe(signal)) {
        // A thaw wakes acquisitions, but isn't a new connection for existing observers.
        if (value !== last) yield value
        last = value
      }
    },
    async acquire(signal: AbortSignal) {
      signal.throwIfAborted()
      for await (const value of health.observe(signal)) {
        signal.throwIfAborted()
        if (value.state === 'offline' && value.reason !== 'disconnect') throw new Offline()
        if (value.state !== 'online' || !online || value.generation !== generation) continue
        if (!accepting()) continue
        const current = online
        let connection
        try {
          connection = await kernel.connect(signal)
        } catch (error) {
          if (!accepting() || current.lost.signal.aborted) continue
          throw error
        }
        signal.throwIfAborted()
        const { client, ended } = connection
        if (!accepting() || current.lost.signal.aborted || ended.aborted) continue
        const serverId = client.getLastServerInfoMessage()?.serverId
        if (!serverId) throw new Offline()
        return {
          client, serverId, generation, connectedAt: current.connectedAt, lost: current.lost.signal,
          release() { /* The application owns the connection. */ },
        }
      }
      signal.throwIfAborted()
      throw new Offline()
    },
  }
  return { port, changed, setFrozen }
}
