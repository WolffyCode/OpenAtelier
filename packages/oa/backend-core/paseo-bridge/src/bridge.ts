import { BackendError, capabilities, methods } from '@openatelier/contracts-backend'
import type { Args, Backend, TimelineWatch } from '@openatelier/contracts-backend'
import { summarize, type Configuration } from '@openatelier/backend-core-configuration'
import type { PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { connections, untilEnded } from './access.ts'
import { watch } from './timeline.ts'

type Row = (typeof capabilities)[keyof typeof capabilities]
type Direct = Extract<Row, { kind: 'pass' | 'watch' }>

export interface PaseoBridge {
  readonly dataRoot: string
  readonly backend: Pick<Backend, typeof methods.bootstrap | Direct['id']>
  close(): Promise<void>
}

export function bind(config: Configuration, runtime: PaseoRuntime): PaseoBridge {
  const streams = new Set<TimelineWatch>()
  const lifetime = new AbortController()
  const acquire = connections(runtime, lifetime.signal)
  let closing: Promise<void> | undefined

  async function bootstrap() {
    const connection = await acquire()
    return summarize(config, connection.serverId, connection.workspaceId)
  }

  function handler(row: Direct) {
    if (row.kind === 'watch') {
      return (...args: Args<typeof row.id>) => {
        lifetime.signal.throwIfAborted()
        const stream = watch(acquire, client => client[row.method](...args), () => streams.delete(stream))
        streams.add(stream)
        return stream
      }
    }
    return async (...args: unknown[]) => {
      const { client, ended } = await acquire()
      const signal = AbortSignal.any([ended, lifetime.signal])
      return untilEnded(signal, () => Reflect.apply(client[row.method], client, args))
    }
  }

  async function shutdown() {
    lifetime.abort(new BackendError('oa:error.offline'))
    const releases = await Promise.allSettled(Array.from(streams, stream => stream.release()))
    await runtime.close()
    const failures = releases.filter(result => result.status === 'rejected').map(result => result.reason)
    if (failures.length) throw new AggregateError(failures, 'Failed to release observations')
  }

  const direct = Object.values(capabilities).filter(row => row.kind === 'pass' || row.kind === 'watch')
  const backend = Object.fromEntries([
    [methods.bootstrap, bootstrap], ...direct.map(row => [row.id, handler(row)]),
  ]) as PaseoBridge['backend']
  return { dataRoot: config.dataRoot, backend: Object.freeze(backend), close: () => closing ??= shutdown() }
}
