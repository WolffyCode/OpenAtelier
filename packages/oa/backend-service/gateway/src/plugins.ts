/** One routing decision for the browser, the authenticated CLI and each managed backend. */
import {
  BackendError, methods, type Backend, type PluginEndpoint, type PluginStream,
} from '@openatelier/contracts-backend'
import {
  apiIds, PluginContractError, validateValue, type Json, type PluginManifest, type PluginRecord,
} from '@openatelier/contracts-plugin'
import { createPluginManager } from '@openatelier/backend-core-plugin-manager'
import { launchPlugin } from '@openatelier/backend-service-plugin-runtime'
import { commandSocket } from './cli.ts'

type Caller = 'cli' | 'web' | 'settings' | PluginRecord
function boundary(error: unknown) {
  if (error instanceof BackendError) return error
  return new BackendError(error instanceof PluginContractError ? 'oa:error.invalid' : 'oa:error.unavailable')
}

/** Begin with trusted public capabilities and an explicit list of official providers. */
export async function pluginService(root: string, official: PluginManifest[], backend: Backend) {
  let closing = false
  const manager = createPluginManager(root, official, ({ record, source, failed }) => launchPlugin({
    manifest: record.manifest, source, failed, service: endpoint(record),
  }))

  function resolve(caller: Caller, id: string, input: unknown, stream: boolean) {
    if (closing) throw new BackendError('oa:error.offline')
    const { provider, api, process } = manager.lookup(id)
    if (stream !== !!api.stream) throw new BackendError('oa:error.unsupported')
    if (api.permission === 'oa:plugins.manage' && id !== apiIds.list && caller !== 'cli' && caller !== 'settings') throw new BackendError('oa:error.forbidden')
    if (caller === 'settings' && (provider.kind !== 'public' || api.permission !== 'oa:plugins.manage' || id === apiIds.list)) {
      throw new BackendError('oa:error.forbidden')
    }
    if (typeof caller !== 'string') {
      if (!manager.allowed(caller) || !caller.grants?.includes(api.permission) ||
          (provider.kind === 'user' && !caller.manifest.requires?.includes(provider.manifest.id))) {
        throw new BackendError('oa:error.forbidden')
      }
    }
    const args = validateValue(api.input, input)
    if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new BackendError('oa:error.invalid')
    return { provider, api, process, args }
  }

  async function invoke(caller: Caller, id: string, input: unknown, revisionSeen?: number, bundle?: unknown) {
    try {
      const { provider, api, process, args } = resolve(caller, id, input, false)
      let value: unknown
      if (provider.kind === 'public') {
        if (id === apiIds.bootstrap) value = await backend[methods.bootstrap]()
        else if (id === apiIds.history) value = await backend[methods.history]()
        else if (id === apiIds.list) value = manager.catalog(caller === 'cli')
        else value = await manager.manage(id, args as Parameters<typeof manager.manage>[1], revisionSeen, bundle)
      } else {
        if (!process) throw new BackendError('oa:error.unavailable')
        value = await process.invoke(id, args)
        if (!manager.allowed(provider)) throw new BackendError('oa:error.cancelled')
      }
      if (typeof caller !== 'string' && !manager.allowed(caller)) throw new BackendError('oa:error.cancelled')
      return validateValue(api.output, value)
    } catch (error) { throw boundary(error) }
  }

  function endpoint(caller: Caller): PluginEndpoint {
    return {
      invoke: (id, input) => invoke(caller, id, input),
      subscribe(id, input): PluginStream<Json> {
        try {
          const { provider, api, process, args } = resolve(caller, id, input, true)
          if (!process) throw new BackendError('oa:error.unavailable')
          const stream = process.subscribe(id, args)
          return {
            release: () => stream.release(),
            async *[Symbol.asyncIterator]() {
              try {
                for await (const value of stream) {
                  if (typeof caller !== 'string' && !manager.allowed(caller)) break
                  if (!manager.allowed(provider)) break
                  yield validateValue(api.output, value)
                }
              } catch (error) { throw boundary(error) } finally { await stream.release() }
            },
          }
        } catch (error) { throw boundary(error) }
      },
    }
  }

  let closeSocket: () => Promise<void>
  try {
    await manager.start()
    closeSocket = await commandSocket(root, (id, args) => invoke('cli', id, args))
  } catch (error) {
    await manager.close()
    throw error
  }
  function settingsCatalog() {
    const snapshot = manager.catalog(true)
    const plugins = snapshot.plugins.filter(entry => entry.kind !== 'public')
    const apis = plugins.flatMap(entry => entry.enabled ? entry.manifest.apis : [])
    return { ...snapshot, plugins, apis }
  }
  return {
    settingsCatalog,
    inspect(bundle: unknown) {
      try { return manager.inspect(bundle) } catch (error) { throw boundary(error) }
    },
    async apply(id: string, input: unknown, revision: number) {
      if (id === apiIds.install && input && typeof input === 'object' && 'bundle' in input) {
        const { bundle, ...approval } = input
        await invoke('settings', id, approval, revision, bundle)
      } else await invoke('settings', id, input, revision)
      return settingsCatalog()
    },
    list: () => invoke('web', apiIds.list, {}),
    changes: manager.changes,
    invoke: (id: string, input: unknown) => invoke('web', id, input),
    subscribe: endpoint('web').subscribe,
    module: manager.module,
    async close() {
      closing = true
      try { await closeSocket() } finally { await manager.close() }
    },
  }
}

export type PluginService = Awaited<ReturnType<typeof pluginService>>
