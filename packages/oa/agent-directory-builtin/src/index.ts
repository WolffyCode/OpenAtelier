/**
 * In-process DeepSeek management through the Host's public Session services.
 * @module @openatelier/agent-directory-builtin
 */
import { EventEmitter, on } from 'node:events'
import type { Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import { brandString } from '@deepseek-ai/dsh-brand'
import z from '@deepseek-ai/schemastery'
import type { AgentProvider, HostSource, InstanceId, ProviderRegistry } from '@openatelier/agent-contracts/host'
import { BuiltinActions } from './actions.ts'
import { builtinCalls } from './calls.ts'
import { describeBuiltin, keepDefault, type BuiltinHostServices, type OfferedProvider } from './catalog.ts'
import { builtinKey, deepSeekId } from './identity.ts'
import { BuiltinSessionSource } from './sessions.ts'

/** Host plugin name. */
export const name = 'oaBuiltinDeepSeek'
/** The optional reading service is looked up at the time of each operation. */
export const inject = ['oaHostSource', 'oaProviderRegistry', 'llm', 'agentDefaultModel',
  'permissionPresets', 'sessionController', 'sessionPersistence', 'workspaceController', 'workspaceRegistry']

/** How the model providers are offered. The providers themselves are configured where they run. */
export interface Config {
  /** In the user's order. One that is not among them comes after these and is offered. */
  suppliers: Volatile<OfferedProvider[]>
  /** The provider every new conversation starts on. Without it a new conversation starts on the one used last. */
  defaultSupplier: Volatile<string | undefined>
}

/** How the model providers are offered; a change applies at once. */
export const Config = z.object({
  suppliers: z.array(z.object({ id: z.string().required(), note: z.string(), enabled: z.boolean() })).default([]).volatile(),
  defaultSupplier: z.string().volatile(),
})

export type { OfferedProvider } from './catalog.ts'

const catalogChanged = 'catalog'
const sessionsChanged = 'sessions'

async function watch(stream: AsyncIterable<unknown>, changed: () => void) {
  for await (const _frame of stream) changed()
}

async function* revisions(events: EventEmitter, key: string, signal: AbortSignal) {
  const changes = on(events, key, { signal })
  try {
    yield
    for await (const _change of changes) yield
  } finally { await changes.return?.() }
}

/**
 * Register one embedded agent for the current Host generation.
 * @param ctx Host identity, provider registry and upstream Session services.
 * @param config How the model providers are offered.
 */
export function apply(ctx: BuiltinHostServices & { oaHostSource: HostSource; oaProviderRegistry: ProviderRegistry }, config: Config): void {
  const hostId = ctx.oaHostSource.local().id
  const instance = brandString<InstanceId>(hostId)
  const source = new BuiltinSessionSource(ctx, instance)
  const actions = new BuiltinActions(ctx, source)
  const events = new EventEmitter()
  const refresh = (): void => { events.emit(catalogChanged) }
  const changed = (): void => { events.emit(sessionsChanged) }
  ctx.on('permission-presets/catalog-changed', refresh)
  const settle = (): void => {
    refresh()
    keepDefault(ctx, config.defaultSupplier.get()).catch((error: unknown) => {
      ctx.logger.warn('New conversations do not start on the chosen model provider', error)
    })
  }
  ctx.on('loader/volatile-update', settle)
  ctx.on('llm/adapters-updated', settle)
  ctx.on('llm/models-updated', settle)
  // A key that came or went is all there may be to a provider starting or stopping to serve.
  ctx.on('credentials/reference-updated', settle)
  // Picking a model in a conversation moves the default of the next one.
  ctx.on('settings/document-updated', settle)
  ctx.on('api-session/added', changed)
  ctx.on('api-session/removed', changed)
  ctx.on('api-session/status', changed)
  ctx.on('api-session/activity', changed)
  const provider: AgentProvider = {
    key: builtinKey, instance, agentIds: [deepSeekId], presentation: 'embedded',
    async *catalog(_query, signal) {
      for await (const _revision of revisions(events, catalogChanged, signal)) {
        yield { kind: 'baseline', entries: [await describeBuiltin(ctx, hostId, {
          providers: config.suppliers.get(), defaultProvider: config.defaultSupplier.get(),
        })] }
      }
    },
    refresh() { refresh(); return Promise.resolve() },
    calls: (native, mark, signal) => builtinCalls(ctx, native, mark, signal),
    async *sessions(signal) {
      signal.throwIfAborted()
      const lifetime = new AbortController()
      const scope = AbortSignal.any([signal, lifetime.signal])
      const baseline = Promise.withResolvers<void>()
      const subscriptions = Promise.all([
        watch(ctx.sessionController.control(scope), changed),
        watch(ctx.workspaceController.follow(scope), changed),
        source.watchReading(scope, baseline.resolve, changed),
      ]).catch((error: unknown) => { lifetime.abort(error) })
      const cancel = (): void => { baseline.reject(scope.reason) }
      scope.addEventListener('abort', cancel, { once: true })
      try {
        await baseline.promise
        for await (const _revision of revisions(events, sessionsChanged, scope)) {
          scope.throwIfAborted()
          yield { kind: 'baseline', entries: await source.list(scope) }
        }
      } catch (error) {
        lifetime.signal.throwIfAborted()
        throw error
      } finally {
        scope.removeEventListener('abort', cancel)
        lifetime.abort()
        await subscriptions
      }
    },
    create: (request, signal) => actions.create(request, signal),
    configure: (native, input, signal) => actions.configure(native, input, signal),
    async mutate(native, command, signal) {
      await actions.mutate(native, command, signal)
      changed()
    },
  }
  ctx.effect(() => ctx.oaProviderRegistry.register(provider))
}
