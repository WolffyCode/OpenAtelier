/** Public arguments select a subset of the official client's transportable fields. */
import type { DaemonClient, FetchAgentOptions, FetchAgentTimelineCursor } from '@getpaseo/client/internal/daemon-client'
import type { SessionOutboundMessage } from '@getpaseo/protocol/messages'
import type { PublicError } from './errors.ts'
import type { methods, protocol } from './methods.ts'

/** Exact native catalog identifier. Membership is checked against the current deployment. */
export type Provider = Create['provider'] & string
/** The two native adapters supported for local conversations. */
export type ProviderFamily = 'claude' | 'codex'
/** The external identity stays distinct from the adapter that asks for permission. */
export type ProviderSelection = { id: Provider; family: ProviderFamily; model: string | null }
/** Availability is observed at query time. */
export type ProviderSummary = ProviderSelection & { available: boolean }
/** The browser can select a provider but cannot supply its launch configuration. */
export type Bootstrap = {
  instanceId: string
  status: 'oa:connecting' | 'oa:ready' | 'oa:offline'
  workspace: { id: string; cwd: string } | null
  providers: ProviderSummary[]
}

type Input<M extends keyof DaemonClient> = Parameters<Extract<DaemonClient[M], (...args: never[]) => unknown>>
type Create = Input<'createAgent'>[0]
/** Creation and first delivery share one request. */
export type CreateInput = Required<Pick<Create,
  'agentId' | 'workspaceId' | 'initialPrompt' | 'idempotencyKey' | 'clientMessageId'
>> & { provider: Provider }
type Fetch = NonNullable<Input<'fetchAgentTimeline'>[1]>
/** Read a bounded tail or catch up from a known cursor. */
export type FetchOptions = Required<Pick<Fetch, 'limit'>> & {
  projection: Extract<Fetch['projection'], 'projected'>
  wholeTurns: Extract<Fetch['wholeTurns'], true>
} & (
  | { direction: Extract<Fetch['direction'], 'tail'> }
  | { direction: Extract<Fetch['direction'], 'after'>; cursor: FetchAgentTimelineCursor }
)
/** A cursor is scoped to the single agent in this subscription. */
export type WatchOptions = Required<Pick<NonNullable<Input<'observeTimeline'>[1]>, 'cursors'>>
type Respond = Input<'respondToPermissionAndWait'>
/** One decision with no input edits or persistent permission changes. */
export type PermissionDecision = { behavior: Extract<Respond[2]['behavior'], 'allow'> }
  | { behavior: Extract<Respond[2]['behavior'], 'deny'> }
/** Native resolution, including the original permission request ID. */
export type PermissionResult = Awaited<ReturnType<DaemonClient['respondToPermissionAndWait']>>
/** Native subscription acknowledgement, repeated when the observation is restored. */
export type TimelineSnapshot = Awaited<ReturnType<DaemonClient['observeTimeline']>['ready']>
/** Only the native timeline event families belong on this subscription. */
export type TimelineUpdate = Extract<SessionOutboundMessage, {
  type: 'agent_stream' | 'agent.timeline.replacement' | 'agent.timeline.rewind'
}>
/** The outer tag identifies the observation callback. Its value stays intact. */
export type TimelineItem = { kind: 'oa:snapshot'; value: TimelineSnapshot } | { kind: 'oa:update'; value: TimelineUpdate }
/** Read once. An error rejects iteration. Release ends observation independently of agent execution. */
export interface TimelineWatch extends AsyncIterable<TimelineItem> {
  /** Idempotently release this observation. */
  release(): Promise<void>
}

type Send = Input<'sendAgentMessage'>
type SendOptions = Required<Pick<NonNullable<Send[2]>, 'messageId'>>
type FetchResult = ReturnType<DaemonClient['fetchAgentTimeline']>
/** One saved document per data root. Revision zero means no document yet. */
export type LayoutSnapshot = { revision: number; layout: string | null }
/** A write must match the revision read by this client. */
export type LayoutWrite = LayoutSnapshot & { layout: string }
/** Selecting a history entry still requires a separate authorization of the current agent. */
export type AgentHistory = { agents: { id: string; title: string | null; provider: Provider; parentAgentId?: string }[] }

/** The complete set of callable capabilities for one authenticated peer. */
export type Backend = {
  [methods.bootstrap]: () => Promise<Bootstrap>
  [methods.loadLayout]: () => Promise<LayoutSnapshot>
  [methods.saveLayout]: (input: LayoutWrite) => Promise<LayoutSnapshot>
  [methods.history]: () => Promise<AgentHistory>
  [methods.create]: (input: CreateInput) => ReturnType<DaemonClient['createAgent']>
  [methods.get]: (input: Pick<FetchAgentOptions, 'agentId'>) => ReturnType<DaemonClient['fetchAgent']>
  [methods.send]: (agentId: Send[0], text: Send[1], options: SendOptions) => ReturnType<DaemonClient['sendAgentMessage']>
  [methods.cancel]: DaemonClient['cancelAgent']
  [methods.fetch]: (agentId: Input<'fetchAgentTimeline'>[0], options: FetchOptions) => FetchResult
  [methods.watch]: (agentIds: [string], options?: WatchOptions) => TimelineWatch
  [methods.respond]: (agentId: Respond[0], requestId: Respond[1], response: PermissionDecision) => Promise<PermissionResult>
}

/** Registered names only. */
export type Method = keyof Backend
/** Methods that produce one result. */
export type CallMethod = Exclude<Method, typeof methods.watch>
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
export type ClientFrame = HelloFrame | CallFrame | OpenFrame | CloseFrame | SendFrame | AckFrame
/** A successful void return uses JSON null. */
export type ResultFrame = { type: 'oa:result'; requestId: string } & (
  | { ok: true; value: Exclude<Result<CallMethod>, void> | null }
  | { ok: false; error: PublicError }
)
/** The transport ID is independent of the native subscription ID inside the item. */
export type ItemFrame<Value = TimelineItem> = { type: 'oa:stream.item'; subscriptionId: string; item: Value }
/** Final frame for either release or failure. */
export type EndFrame = { type: 'oa:stream.end'; subscriptionId: string; error?: PublicError }
/** Server traffic on the authenticated connection. */
export type ServerFrame = HelloFrame | ResultFrame | OpenedFrame | ItemFrame<unknown> | EndFrame
