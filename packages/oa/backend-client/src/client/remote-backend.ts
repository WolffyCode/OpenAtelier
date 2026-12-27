/** The backend's calls over the connection of the window. */
import type { RemoteFailure, RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import {
  type Backend, createBackendError, errorOf, hostCalls, type HostId, type PluginId, type Watch, type WatchItem, type WireAnswer,
  type WireArgument, type WireItem,
} from '@openatelier/backend-contract'

/** The two methods the backend has for windows. */
export interface BackendWireCalls {
  call(
    hostId: HostId, name: string, args: readonly WireArgument[], skippedHooks: readonly PluginId[],
  ): Promise<RemoteResult<WireAnswer>>
  watch(hostId: HostId, name: string, args: readonly WireArgument[]): RemoteStreamHandle<WireItem, never>
}

const CARRIER_LOST = 'gateway/carrier-lost'

/** Functions and signals stay here, as `Crossing` has it in the types. */
function crossing(value: unknown): WireArgument {
  const text = JSON.stringify({ value }, (_key, field: unknown) => field instanceof AbortSignal ? undefined : field)
  return JSON.parse(text) as WireArgument
}

/** The official client says the same of its own connection, so an interface has one answer to both. */
function lostUnderway(cause: unknown): Error {
  const error = createBackendError({ message: 'Connection lost', code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })
  return Object.assign(error, { cause })
}

function explained(failure: RemoteFailure): Error {
  if (failure.code === CARRIER_LOST) return lostUnderway(failure)
  return Object.assign(createBackendError({ message: failure.message, code: failure.code }), { cause: failure })
}

/** One subscription over the window's connection. */
class RemoteWatch implements Watch<unknown, unknown> {
  private isDisposed = false

  constructor(private readonly handle: RemoteStreamHandle<WireItem, never>) {}

  dispose(): void {
    this.isDisposed = true
    this.handle.dispose()
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<WatchItem<unknown, unknown>, void, undefined> {
    try {
      for await (const item of this.handle) {
        if (item.kind === 'failed') throw errorOf(item.failure)
        yield item
      }
    } catch (error) {
      if (this.isDisposed) return
      const isCarrier = error instanceof Error && 'code' in error && error.code === CARRIER_LOST
      throw isCarrier ? lostUnderway(error) : error
    } finally {
      this.handle.dispose()
    }
    // Only the reader ends a subscription; one that ends otherwise ended with the backend.
    if (!this.isDisposed) throw lostUnderway(undefined)
  }
}

/**
 * Makes the calls of every computer.
 * @param wire - the backend's methods for windows.
 * @returns `ctx.oaBackend`.
 */
export function remoteBackend(wire: BackendWireCalls): Backend {
  return {
    host: hostId => hostCalls({
      async request(name, args, skippedHooks) {
        const result = await wire.call(hostId, name, args.map(crossing), skippedHooks)
        if (!result.ok) throw explained(result.error)
        const answer = result.value
        if (!answer.ok) throw errorOf(answer.failure)
        return answer.value
      },
      open: (name, args) => new RemoteWatch(wire.watch(hostId, name, args.map(crossing))),
    }),
  }
}
