import type { DaemonClient, FetchAgentOptions } from '@getpaseo/client/internal/daemon-client'
import type { CreationSnapshot, SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { DirectCapability, Source } from './capabilities/index.ts'
import type { RemoteError } from './errors.ts'
import type { capabilities, methods, protocol } from './methods.ts'
import type { LayoutView } from './layout.ts'
import type { EditBatch, EditReceipt, LayoutFeed } from './records.ts'
import type { PluginStream } from './plugins.ts'
import type { PreferenceBatch, PreferencesFeed } from './preferences.ts'

export type Bootstrap = {
  instanceId: string
  status: 'oa:connecting' | 'oa:ready' | 'oa:offline'
  workspace: { id: string; cwd: string } | null
  /** Configured path, supplied only while the ready service has no default workspace. */
  defaultDirectory?: string
}

export type AgentDirectory = Awaited<ReturnType<DaemonClient['fetchAgents']>>
export type AgentHistory = Awaited<ReturnType<DaemonClient['fetchAgentHistory']>>
export type ProviderSnapshot = Awaited<ReturnType<DaemonClient['getProvidersSnapshot']>>
export type TimelineSnapshot = Awaited<ReturnType<DaemonClient['observeTimeline']>['ready']>
export type WatchItem<Snapshot> =
  | { kind: 'snapshot'; value: Snapshot }
  | { kind: 'update'; value: SessionOutboundMessage }
export type { CreationSnapshot }
export type CreationQuery = Pick<CreationSnapshot, 'kind' | 'idempotencyKey'>
export type CreationItem = { kind: 'snapshot'; value: CreationSnapshot | null }
export type TimelineItem = WatchItem<TimelineSnapshot>
export type TimelineWatch = PluginStream<TimelineItem>
export type AgentsItem = WatchItem<Awaited<ReturnType<DaemonClient['observeAgents']>['ready']>>
export type EventsItem = WatchItem<Awaited<ReturnType<DaemonClient['observeEvents']>['ready']>>
export type DirectorySuggestions = Awaited<ReturnType<DaemonClient['getDirectorySuggestions']>>
export type QueueSnapshot = ReturnType<ReturnType<DaemonClient['agentQueue']>['getSnapshot']>

type Options<T> = T extends object ? Omit<T, 'requestId' | 'subscribe' | 'signal' | 'onEvent'> : T
type WireTuple<T extends unknown[], I> = { [K in keyof T]: K extends I ? Options<T[K]> : T[K] }
type NativeMethod<R extends DirectCapability> = Extract<DaemonClient[R['method']], (...args: never[]) => unknown>
// Remove only excess trailing slots, retaining the native tuple's labels and optional positions.
type Cut<T extends unknown[], Max extends number> = `${Max}` extends keyof T
  ? T extends [...infer Rest, unknown?] ? Cut<Rest, Max> : never
  : T
type NativeArgs<R extends DirectCapability> = R['method'] extends 'fetchAgent'
  ? [input: FetchAgentOptions | string]
  : Parameters<NativeMethod<R>>
export type DirectArgs<R extends DirectCapability> = WireTuple<
  Cut<NativeArgs<R>, R['max']>, R extends { options: number } ? `${R['options']}` : never
>

type DirectReturn<R extends DirectCapability, T = ReturnType<NativeMethod<R>>> =
  R extends { act: infer A extends keyof T } ? T[A] extends () => infer V ? Promise<V> : never
    : R['kind'] extends 'watch' ? T extends { ready: Promise<infer S> } ? PluginStream<WatchItem<S>> : never
      : R['kind'] extends 'store' ? T extends { getSnapshot(): infer S } ? PluginStream<S> : never
        : T
export type DirectMethod<R extends DirectCapability> = DirectArgs<R> extends infer A extends unknown[]
  ? (...args: A) => DirectReturn<R> : never

type Local = {
  [methods.watchCreation]: (query: CreationQuery) => PluginStream<CreationItem>
  [methods.bootstrap]: () => Promise<Bootstrap>
  [methods.readLayout]: () => PluginStream<LayoutFeed>
  [methods.editLayout]: (input: EditBatch) => Promise<EditReceipt>
  [methods.lastView]: (...args: [] | [LayoutView]) => Promise<LayoutView | null>
  [methods.readPreferences]: () => PluginStream<PreferencesFeed>
  [methods.editPreferences]: (input: PreferenceBatch) => Promise<EditReceipt>
  [methods.grantFile]: () => Promise<{ ticket: string }>
}

type Rows = typeof capabilities
export type Backend = {
  [K in keyof Rows]: Rows[K] extends DirectCapability ? DirectMethod<Rows[K]> : K extends keyof Local ? Local[K] : never
}
/* The gateway consumes a source and delivers a subscription to each caller. A store has nothing to show until Paseo is there. */
export type BackendHandlers = {
  [K in keyof Backend]: Rows[K]['kind'] extends 'feed' | 'store'
    ? Backend[K] extends (...args: infer A) => PluginStream<infer V>
      ? (...args: A) => Source<Rows[K]['kind'] extends 'store' ? V | undefined : V> : never
    : Backend[K]
}
export type Method = keyof Backend
export type CallMethod = { [K in Method]: Rows[K]['kind'] extends 'own' | 'pass' ? K : never }[Method]
/** Positional arguments for a registered method. */
export type Args<M extends Method> = Parameters<Backend[M]>
/** Successful local return value. */
export type Result<M extends CallMethod> = Awaited<ReturnType<Backend[M]>>

/** Both peers send this frame before accepting traffic. */
export type HelloFrame = { type: 'oa:hello'; protocol: typeof protocol }
/** Discriminating by method narrows the tuple at the dispatch site. */
export type CallFrame<Name extends CallMethod = CallMethod> = {
  [M in Name]: { type: 'oa:call'; requestId: string; method: M; args: Args<M> }
}[Name]
/** A subscription ID belongs only to the connection that opened it. */
export type OpenFrame<Name extends string = typeof methods.watch, Arguments = Args<typeof methods.watch>> = {
  type: 'oa:stream.open'
  subscriptionId: string
  method: Name
  args: Arguments
  pluginId?: string
}
/** Releases one subscription without cancelling the agent. */
export type CloseFrame = { type: 'oa:stream.close'; subscriptionId: string }
export type AckFrame = { type: 'oa:stream.ack'; subscriptionId: string }
export type SendFrame = { type: 'oa:stream.send'; subscriptionId: string; value: unknown }
export type OpenedFrame = { type: 'oa:stream.opened'; subscriptionId: string }
/** Accepted browser traffic. */
type OpenFrames = { [M in Exclude<Method, CallMethod>]: OpenFrame<M, Args<M>> }[Exclude<Method, CallMethod>]
export type ClientFrame = HelloFrame | { type: 'oa:ping' } | CallFrame | OpenFrames | CloseFrame | SendFrame | AckFrame
/** Absent value means undefined; null remains an explicit return value. */
export type ResultFrame = { type: 'oa:result'; requestId: string } & (
  | { ok: true; value?: unknown }
  | { ok: false; error: RemoteError }
)
/** The transport ID is independent of the native subscription ID inside the item. */
export type ItemFrame<Value = TimelineItem> = { type: 'oa:stream.item'; subscriptionId: string; item: Value }
/** Final frame for either release or failure. */
export type EndFrame = { type: 'oa:stream.end'; subscriptionId: string; error?: RemoteError }
/** Server traffic on the authenticated connection. */
export type ServerFrame = HelloFrame | { type: 'oa:pong' } | ResultFrame | OpenedFrame | ItemFrame<unknown> | EndFrame
