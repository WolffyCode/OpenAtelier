import { BackendError, capabilities, methods } from '@openatelier/contracts-backend'
import type {
  Args, BackendHandlers, CreationQuery, FileReadResult, FileUploadInput, FileUploadResult, PluginStream,
} from '@openatelier/contracts-backend'
import { summarize, type Configuration } from '@openatelier/backend-core-configuration'
import { PaseoRuntimeError, resolveFolder, type PaseoConnection, type PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { connections, untilEnded } from './access.ts'
import { interrupted } from './interrupted.ts'
import { openQueue } from './queue.ts'
import { readAllowed } from './readable.ts'
import { watch } from './watch.ts'

type Row = (typeof capabilities)[keyof typeof capabilities]
type Direct = Extract<Row, { kind: 'pass' | 'watch' | 'store' }>

/** Bytes do not fit into the JSON of the socket. The gateway moves them over HTTP, for the window that asked. */
export interface Files {
  upload(input: FileUploadInput): Promise<FileUploadResult>
  /** See {@link readAllowed}. */
  read(agentId: string, path: string): Promise<FileReadResult>
}

export interface PaseoBridge {
  programs?(): Promise<{ node: string; worker: string } | undefined>
  readonly dataRoot: string
  backend(owner: AbortSignal): Pick<BackendHandlers, typeof methods.bootstrap | Direct['id']>
  /** Uses the connection of the same owner. */
  files(owner: AbortSignal): Files
  /** See {@link interrupted}. */
  interrupted(): ReturnType<typeof interrupted>
  close(): Promise<void>
}

export function bind(config: Configuration, runtime: PaseoRuntime, programs?: PaseoBridge['programs']): PaseoBridge {
  const streams = new Set<PluginStream<unknown>>()
  const lifetime = new AbortController()
  const acquire = connections(runtime, lifetime.signal)
  let closing: Promise<void> | undefined

  const direct = Object.values(capabilities).filter(row => row.kind === 'pass' || row.kind === 'watch' || row.kind === 'store')
  // A refresh can overtake a creation waiting for the service. Only the outstanding calls are held here.
  const creating = new Set<CreationQuery & { done: Promise<unknown> }>()
  function trackCreation<T>(kind: CreationQuery['kind'], key: string | undefined, run: () => Promise<T>) {
    const done = run()
    if (!key) return done
    const pending = { kind, idempotencyKey: key, done }
    creating.add(pending)
    return done.finally(() => creating.delete(pending))
  }
  const callers = new WeakMap<AbortSignal, ReturnType<typeof admit>>()

  /** One connection to Paseo for each window, however it calls. */
  function callerOf(owner: AbortSignal) {
    let caller = callers.get(owner)
    if (!caller) callers.set(owner, caller = admit(owner))
    return caller
  }

  function admit(owner: AbortSignal) {
    const link = new AbortController()
    let pending = 0
    function drain() {
      if (owner.aborted && !pending) link.abort()
    }
    owner.addEventListener('abort', drain, { once: true })

    // A disconnected page no longer needs observations, but its submitted calls still own the link.
    async function call<T>(run: (connection: PaseoConnection) => T | Promise<T>): Promise<T> {
      owner.throwIfAborted()
      pending++
      try {
        return await runtime.request(async () => run(await acquire(link.signal)))
      } catch (error) {
        if (error instanceof PaseoRuntimeError && error.code === 'oa:runtime.installation') {
          throw new BackendError('oa:error.unavailable', error.message)
        }
        throw error
      } finally {
        pending--
        drain()
      }
    }

    /** Hands one request to Paseo, which alone decides how long it may take. */
    function pass<T>(run: (client: PaseoConnection['client']) => Promise<T>) {
      return call(({ client, ended }) => untilEnded(AbortSignal.any([ended, lifetime.signal]), () => run(client)))
    }
    return { call, pass, acquire: (signal?: AbortSignal) => acquire(link.signal, signal) }
  }

  function files(owner: AbortSignal): Files {
    const { pass } = callerOf(owner)
    return {
      upload: input => pass(client => client.uploadFile(input)),
      read: (agentId, path) => pass(async (client) => {
        const found = await client.fetchAgent(agentId)
        if (!found) throw new BackendError('oa:error.not-found', '没有这段对话')
        const { cwd } = found.agent
        const places = { dataRoot: config.dataRoot, ...await config.readProtection(cwd, (await programs?.())?.node) }
        return readAllowed(cwd, path, places, (folder, file) => client.readFile(folder, file))
      }),
    }
  }

  function backend(owner: AbortSignal) {
    const { call, pass, acquire } = callerOf(owner)
    // Multiple drafts on one connection can have opened before and after a mount changed.
    const defaults = new Map<string, string>()

    function bootstrap() {
      return call(async ({ serverId, workspace, ended }) => {
        const signal = AbortSignal.any([ended, lifetime.signal])
        try {
          const opened = await untilEnded(signal, workspace)
          defaults.set(opened.id, opened.cwd)
          return summarize(serverId, opened)
        } catch (error) {
          if (!(error instanceof PaseoRuntimeError) || error.code !== 'oa:runtime.workspace') throw error
          // Only a new conversation needs it. The existing ones have folders of their own.
          return summarize(serverId, { defaultDirectory: config.workspacePath })
        }
      })
    }

    function matches(expected: string) {
      try { return resolveFolder(config) === expected } catch (error) {
        if (error instanceof PaseoRuntimeError && error.code === 'oa:runtime.workspace') return false
        throw error
      }
    }

    function folderChanged(cause?: unknown) {
      return Object.assign(new BackendError('oa:error.workspace-changed'), { defaultDirectory: config.workspacePath, cause })
    }

    function create(...args: Args<typeof methods.create>) {
      const [input] = args
      return call(({ client, ended }) => {
        const signal = AbortSignal.any([ended, lifetime.signal])
        const expected = input?.workspaceId && defaults.get(input.workspaceId)
        return untilEnded(signal, async () => {
          // No intervening await between checking the actual directory and handing off the original request.
          if (expected && ((input.cwd !== undefined && input.cwd !== expected) || !matches(expected))) throw folderChanged()
          try { return await client.createAgent(...args) } catch (error) {
            if (expected && !matches(expected)) throw folderChanged(error)
            throw error
          }
        })
      })
    }

    function handler(row: Direct) {
      if (row.id === methods.create) return (...args: Args<typeof methods.create>) =>
        trackCreation('agent', args[0]?.idempotencyKey, () => create(...args))
      if (row.id === methods.createWorkspace) return (...args: Args<typeof methods.createWorkspace>) =>
        trackCreation('workspace', args[0]?.idempotencyKey, () => pass(client => client.createWorkspace(...args)))
      if (row.kind === 'watch') {
        function open(observe: Parameters<typeof watch>[1], connect: Parameters<typeof watch>[0] = acquire) {
          lifetime.signal.throwIfAborted()
          owner.throwIfAborted()
          const stream = watch(connect, observe, () => streams.delete(stream), row.id === methods.watchCreation)
          streams.add(stream)
          return stream
        }
        if (row.id === methods.watchCreation) {
          return ({ kind, idempotencyKey }: Args<typeof methods.watchCreation>[0]) =>
            open(link => link.observeCreation(kind, idempotencyKey), async (signal) => {
              const pending = [...creating].filter(call => call.kind === kind && call.idempotencyKey === idempotencyKey)
              if (pending.length) await untilEnded(signal, () => Promise.allSettled(pending.map(call => call.done)))
              return acquire(signal)
            })
        }
        return (...args: Args<typeof row.id>) => open(({ client }) => Reflect.apply(client[row.method], client, args))
      }
      if (row.kind === 'store') return (agentId: string) => openQueue(acquire, agentId)
      return (...args: unknown[]) => pass(async (client) => {
        const result: unknown = Reflect.apply(client[row.method], client, args)
        return 'act' in row ? Reflect.apply(Reflect.get(result as object, row.act), result, []) : result
      })
    }

    return Object.freeze(Object.fromEntries([
      [methods.bootstrap, bootstrap], ...direct.map(row => [row.id, handler(row)]),
    ])) as ReturnType<PaseoBridge['backend']>
  }

  async function shutdown() {
    lifetime.abort(new BackendError('oa:error.offline'))
    const releases = await Promise.allSettled(Array.from(streams, stream => stream.release()))
    await runtime.close()
    const failures = releases.filter(result => result.status === 'rejected').map(result => result.reason)
    if (failures.length) throw new AggregateError(failures, 'Failed to release observations')
  }

  return { dataRoot: config.dataRoot, backend, files, interrupted: () => interrupted(runtime), close: () => closing ??= shutdown() }
}
