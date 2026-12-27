/** The paseo service as the runtime of the earlier design runs it, until `kernel/` runs it itself. */
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import { createBackendError, type KernelStatus } from '@openatelier/backend-contract'
import type { Lease, Runtime } from '@openatelier/paseo-runtime'
import type { Kernel, KernelConnection } from './kernel/contract.ts'

const stopMs = 8_000

/** @param runtime - what runs the paseo service.
 * @param home - the folder it runs in.
 * @returns the kernel, without the raw channel, which only `oa` needs. */
export function borrowKernel(runtime: Runtime<DaemonClient>, home: string): Omit<Kernel, 'openChannel'> {
  // Held and never given back, so the runtime does not stop the paseo service for want of a reader.
  let held: Lease<DaemonClient> | undefined
  const versionNow = () => held?.client.getLastServerInfoMessage()?.version ?? ''
  const statusOf = (health: typeof runtime.health): KernelStatus => {
    if (health.state === 'online') return { state: 'online', version: versionNow() }
    if (health.state !== 'offline') return { state: 'starting' }
    if (health.reason === 'disconnect') return { state: 'reconnecting', version: versionNow() }
    return { state: 'offline', reason: health.reason === 'identity' ? 'identity' : 'failed', logTail: [] }
  }
  const connect = async (signal: AbortSignal): Promise<KernelConnection> => {
    if (held === undefined || held.lost.aborted) {
      try {
        held = await runtime.acquire(signal)
      } catch (cause) {
        signal.throwIfAborted()
        throw Object.assign(createBackendError({ message: 'The paseo service is not connected', code: 'oa/kernel-offline' }), { cause })
      }
    }
    return { client: held.client, ended: held.lost }
  }
  return {
    home,
    // The runtime of the earlier design does not tell.
    process: undefined,
    get status() {
      return statusOf(runtime.health)
    },
    async *observe(signal) {
      for await (const health of runtime.observe(signal)) yield statusOf(health)
    },
    connect,
    async restart() {
      const signal = AbortSignal.timeout(stopMs)
      await runtime.stop('dispose', performance.now() + stopMs, signal)
      await connect(signal)
    },
  }
}
