/** One routing decision for the browser, the authenticated CLI and each managed backend. */
import {
  BackendError, type Open, type PluginLauncher, type PluginStream,
} from '@openatelier/contracts-backend'
import {
  apiIds, PluginContractError, validateValue, type ApiDeclaration, type Json, type PluginManifest, type PluginRecord,
} from '@openatelier/contracts-plugin'
import { createPluginManager } from '@openatelier/backend-core-plugin-manager'
import type { Access } from './access.ts'
import { listen } from './streams.ts'
import { commandSocket } from './cli.ts'

type Caller = 'cli' | 'web' | 'settings' | PluginRecord
function boundary(error: unknown) {
  if (error instanceof BackendError) return error
  return new BackendError(error instanceof PluginContractError ? 'oa:error.invalid' : 'oa:error.unavailable')
}

/** Begin with trusted public capabilities and an explicit list of official providers. */
export async function pluginService(root: string, official: PluginManifest[], access: Access, launch: PluginLauncher) {
  let closing = false
  const manager = createPluginManager(root, official, ({ record, source, failed }) => launch({
    manifest: record.manifest, source, failed, service: endpoint(record),
  }), [...access.table.values()].flatMap(row => 'api' in row ? [row.api] : []))

  function webCaller(pluginId?: string): Caller {
    return pluginId === undefined ? 'web' : manager.webPlugin(pluginId)
  }

  function resolve(caller: Caller, id: string, input: unknown, type: ApiDeclaration['type']) {
    if (closing) throw new BackendError('oa:error.offline')
    const { provider, api, process } = manager.lookup(id)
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
    const args = validateValue(api.input, input)
    if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new BackendError('oa:error.invalid')
    return { provider, api, process, args }
  }

  async function invoke(caller: Caller, id: string, input: unknown, revisionSeen?: number, bundle?: unknown) {
    try {
      const { provider, api, process, args } = resolve(caller, id, input, 'call')
      let value: unknown
      if (provider.kind === 'public') {
        if (api.permission !== 'oa:plugins.manage') value = await access.publicCall(id, args)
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

  function endpoint(caller: Caller, web = false) {
    return {
      invoke: (id: string, input: Json) => invoke(caller, id, input),
      subscribe(id: string, input: Json): PluginStream<Json> & { ack(): void } {
        try {
          const { provider, api, process, args } = resolve(caller, id, input, 'subscribe')
          const row = access.table.get(id)
          const feed = row?.kind === 'feed' ? listen(row.source(args)) : undefined
          const stream = feed ?? process?.subscribe(id, args)
          if (!stream) throw new BackendError('oa:error.unavailable')
          let done: Promise<void> | undefined
          function release(): Promise<void> {
            untrack?.()
            return done ??= stream!.release()
          }
          const untrack = typeof caller === 'string' ? undefined : manager.track(caller, release)
          return {
            release,
            ack: () => feed?.ack(),
            async *[Symbol.asyncIterator]() {
              try {
                for await (const value of stream) {
                  if (typeof caller !== 'string' && !manager.allowed(caller)) break
                  if (provider.kind === 'user' && !manager.allowed(provider)) break
                  yield validateValue(api.output, value)
                  if (!web) feed?.ack()
                }
              } catch (error) { throw boundary(error) } finally { await release() }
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
  return {
    settingsCatalog: manager.settingsCatalog,
    inspect(bundle: unknown) {
      try { return manager.inspect(bundle) } catch (error) { throw boundary(error) }
    },
    async apply(id: string, input: unknown, revision: number) {
      if (id === apiIds.install && input && typeof input === 'object' && 'bundle' in input) {
        const { bundle, ...approval } = input
        await invoke('settings', id, approval, revision, bundle)
      } else await invoke('settings', id, input, revision)
      return manager.settingsCatalog()
    },
    list: () => invoke('web', apiIds.list, {}),
    changes: manager.changes,
    invoke: (id: string, input: unknown, pluginId?: string) => invoke(webCaller(pluginId), id, input),
    subscribe: (id: string, input: Json, pluginId?: string) => endpoint(webCaller(pluginId), true).subscribe(id, input),
    connect(id: string, input: unknown, pluginId: string | undefined, signal: AbortSignal,
      out: Parameters<Open<Json, Json, Json>>[1], revoke: () => Promise<void>) {
      try {
        const caller = webCaller(pluginId)
        const { api, args } = resolve(caller, id, input, 'duplex')
        const row = access.table.get(id)
        if (row?.kind !== 'duplex') throw new BackendError('oa:error.unsupported')
        const port = row.open(args, {
          send(value) { if (!signal.aborted) out.send(validateValue(api.output, value)) },
          end: out.end,
          get buffered() { return out.buffered },
        })
        const untrack = typeof caller === 'string' ? undefined : manager.track(caller, revoke)
        return {
          receive: (value: Json) => port.receive(value),
          closed() { untrack?.(); port.closed() },
        }
      } catch (error) { throw boundary(error) }
    },
    module: manager.module,
    async close() {
      closing = true
      try { await closeSocket() } finally { await manager.close() }
    },
  }
}

export type PluginService = Awaited<ReturnType<typeof pluginService>>
