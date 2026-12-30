/** One routing decision for the browser, the authenticated CLI and each managed backend. */
import {
  BackendError, type Open, type PluginLauncher,
} from '@openatelier/contracts-backend'
import {
  apiIds, PluginContractError, type ApiDeclaration, type Json, type PluginManifest, type PluginRecord,
} from '@openatelier/contracts-plugin'
import { createPluginManager } from '@openatelier/backend-core-plugin-manager'
import { checked, type Access } from './access.ts'
import type { Subscription } from './streams.ts'
import { commandSocket } from './cli.ts'

type Caller = 'cli' | 'web' | 'settings' | PluginRecord
function boundary(error: unknown) {
  if (error instanceof BackendError) return error
  return new BackendError(error instanceof PluginContractError ? 'oa:error.invalid' : 'oa:error.unavailable')
}

/** Begin with trusted public capabilities and an explicit list of official providers. */
export async function pluginService(root: string, official: PluginManifest[], access: Access, launch: PluginLauncher) {
  let closing = false
  const lifetime = new AbortController()
  const manager = createPluginManager(root, official, async ({ record, source, failed }) => {
    const owner = new AbortController()
    try {
      const instance = await launch({ manifest: record.manifest, source, failed, service: endpoint(owner.signal, record) })
      return {
        invoke: instance.invoke.bind(instance), subscribe: instance.subscribe.bind(instance),
        close() {
          owner.abort()
          return instance.close()
        },
      }
    } catch (error) {
      owner.abort()
      throw error
    }
  }, access.declarations())

  function webCaller(pluginId?: string): Caller {
    return pluginId === undefined ? 'web' : manager.webPlugin(pluginId)
  }

  function resolve(caller: Caller, id: string, type: ApiDeclaration['type']) {
    if (closing) throw new BackendError('oa:error.offline')
    const { provider, api, process } = manager.lookup(id)
    if (caller === 'cli' && !api.command) throw new BackendError('oa:error.forbidden')
    if (type !== api.type) throw new BackendError('oa:error.unsupported')
    if (api.permission === 'oa:app.manage' && caller !== 'web') throw new BackendError('oa:error.forbidden')
    if (api.permission === 'oa:plugins.manage' && id !== apiIds.list && caller !== 'cli' && caller !== 'settings') throw new BackendError('oa:error.forbidden')
    if (caller === 'settings' && (provider.kind !== 'public' || api.permission !== 'oa:plugins.manage' || id === apiIds.list)) {
      throw new BackendError('oa:error.forbidden')
    }
    if (typeof caller !== 'string') {
      const grants = caller.kind === 'official' ? caller.manifest.permissions : caller.grants
      if (!manager.allowed(caller) || !grants?.includes(api.permission) ||
          (provider.kind === 'user' && caller !== provider && !caller.manifest.requires?.includes(provider.manifest.id))) {
        throw new BackendError('oa:error.forbidden')
      }
    }
    return { provider, api, process }
  }

  async function invoke(owner: AbortSignal, caller: Caller, id: string, input: unknown, revisionSeen?: number, bundle?: unknown) {
    const { provider, api, process } = resolve(caller, id, 'call')
    let value: unknown
    if (provider.kind === 'public' && api.permission !== 'oa:plugins.manage') {
      value = await access.dispatch(owner, id, 'call', access.pluginArguments(api, input))
    } else {
      if ('method' in api) throw new BackendError('oa:error.unsupported')
      const args = checked(api.input, input === undefined ? {} : input)
      if (provider.kind === 'public') {
        try {
          value = id === apiIds.list ? manager.catalog(caller === 'cli')
            : await manager.manage(id, args as Parameters<typeof manager.manage>[1], revisionSeen, bundle)
        } catch (error) { throw boundary(error) }
      } else {
        if (!process) throw new BackendError('oa:error.unavailable')
        value = await process.invoke(id, args)
        if (!manager.allowed(provider)) throw new BackendError('oa:error.cancelled')
      }
      value = checked(api.output, value)
    }
    if (typeof caller !== 'string' && !manager.allowed(caller)) throw new BackendError('oa:error.cancelled')
    return value as Json | undefined
  }

  function endpoint(owner: AbortSignal, caller: Caller, web = false) {
    return {
      invoke: (id: string, input?: Json) => invoke(owner, caller, id, input),
      subscribe(id: string, input?: unknown): Subscription {
        const { provider, api, process } = resolve(caller, id, 'subscribe')
        let stream: Subscription
        if (provider.kind === 'public') {
          stream = access.dispatch(owner, id, 'subscribe', web ? input : access.pluginArguments(api, input))
        } else {
          if (!process || 'method' in api) throw new BackendError('oa:error.unavailable')
          if (web && (!Array.isArray(input) || input.length > 1)) throw new BackendError('oa:error.invalid')
          const value = web ? (input as unknown[])[0] : input
          stream = process.subscribe(id, checked(api.input, value === undefined ? {} : value))
        }
        let done: Promise<void> | undefined
        function release(): Promise<void> {
          untrack?.()
          return done ??= stream.release()
        }
        const untrack = typeof caller === 'string' ? undefined : manager.track(caller, release)
        return {
          release, ack: stream.ack,
          async *[Symbol.asyncIterator]() {
            try {
              for await (const value of stream) {
                if (typeof caller !== 'string' && !manager.allowed(caller)) break
                if (provider.kind === 'user' && !manager.allowed(provider)) break
                yield provider.kind !== 'public' && 'output' in api ? checked(api.output, value) : value
                if (!web) stream.ack?.()
              }
            } finally { await release() }
          },
        }
      },
    }
  }

  let closeSocket: () => Promise<void>
  try {
    await manager.start()
    closeSocket = await commandSocket(root, (owner, id, args) => invoke(owner, 'cli', id, args))
  } catch (error) {
    await manager.close()
    throw error
  }
  return {
    settingsCatalog: manager.settingsCatalog,
    inspect(bundle: unknown) {
      try { return manager.inspect(bundle) } catch (error) { throw boundary(error) }
    },
    async apply(id: string, input: unknown, revision: number) {
      if (id === apiIds.install && input && typeof input === 'object' && 'bundle' in input) {
        const { bundle, ...approval } = input
        await invoke(lifetime.signal, 'settings', id, approval, revision, bundle)
      } else await invoke(lifetime.signal, 'settings', id, input, revision)
      return manager.settingsCatalog()
    },
    list: () => invoke(lifetime.signal, 'web', apiIds.list, {}),
    changes: manager.changes,
    invoke: async (owner: AbortSignal, id: string, input: unknown, pluginId?: string) => invoke(owner, webCaller(pluginId), id, input),
    subscribe: (owner: AbortSignal, id: string, input: unknown, pluginId?: string) =>
      endpoint(owner, webCaller(pluginId), true).subscribe(id, input),
    connect(owner: AbortSignal, id: string, input: unknown, pluginId: string | undefined, signal: AbortSignal,
      out: Parameters<Open<Json, Json, Json>>[1], revoke: () => Promise<void>) {
      const caller = webCaller(pluginId)
      resolve(caller, id, 'duplex')
      const port = access.dispatch(owner, id, 'duplex', input, {
        signal, send: out.send, end: out.end, get buffered() { return out.buffered },
      })
      const untrack = typeof caller === 'string' ? undefined : manager.track(caller, revoke)
      return {
        receive: (value: Json) => port.receive(value),
        closed() { untrack?.(); port.closed() },
      }
    },
    module: manager.module,
    async close() {
      closing = true
      lifetime.abort()
      try { await closeSocket() } finally { await manager.close() }
    },
  }
}

export type PluginService = Awaited<ReturnType<typeof pluginService>>
