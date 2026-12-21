/**
 * Host registration, native Session routing and lifecycle types.
 * @module @openatelier/agent-contracts/host
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type * as ACP from '@agentclientprotocol/sdk'
import type { PluginEntry } from './extensions.ts'
import type * as OA from './public.ts'
import type { OaSessionId } from './ids.ts'

/** Logical provider identity independent of registration lifetime. */
export type ProviderKey = Branded<'openatelier.providerKey'>

/** Provider-local Session identifier. */
export type NativeId = Branded<'openatelier.nativeId'>

/** Identifies the provider instance that owns a native Session. */
export type InstanceId = Branded<'openatelier.instanceId'>

/** Supplies the local identity without exposing the browser Host list. */
export interface HostSource { local(): OA.HostEntry }

/** Native ids are scoped to one provider instance. */
export interface NativeRef {
  readonly provider: ProviderKey
  readonly instance: InstanceId
  readonly id: NativeId
}

/** A provider may claim an existing OpenAtelier id for a known Session. */
export type NativeSession = Omit<OA.SessionEntry, 'ref' | 'undelivered' | 'origin' | 'problem'> & {
  readonly native: NativeRef
  readonly claimedId?: OaSessionId
}

/** Provider changes before directory id resolution. */
export type NativeFrame = OA.Change<NativeSession, NativeRef>

/** The conversation a new Session continues: the provider's own Session to fork, or text from another agent. */
export type NativeOrigin =
  | { readonly kind: 'fork'; readonly native: NativeRef; readonly until?: OA.MessageId }
  | { readonly kind: 'transcript'; readonly text: string }

/**
 * What the directory resolved from the ids in a `CreateInput`. A provider applies what its catalog entry says it
 * takes. Server variables hold credentials: they go to the agent only, never to a log, an index or an error.
 */
export interface SessionResources {
  readonly plugins: readonly PluginEntry[]
  readonly mcpServers: readonly ACP.McpServer[]
  readonly instructions: string
  readonly origin?: NativeOrigin
}

/** What a provider knows of an agent. Its name, icon and place come from the Host's configuration. */
export type AgentReport = Omit<OA.AgentEntry, 'label' | 'icon' | 'order'>

/** Agent reports keyed by logical agent id. */
export type ReportFrame = OA.Change<AgentReport, OA.AgentId>

/** Proposed binding persisted before calling the provider. */
export interface Reservation {
  readonly input: OA.CreateInput
  readonly proposedId: OaSessionId
  readonly resources: SessionResources
}

/** Optional public conversation transport for one provider. */
export interface SessionChannel {
  follow(native: NativeRef, from: OA.Cursor | undefined, signal: AbortSignal): AsyncIterable<OA.ConversationFrame>
  /**
   * Report busy only before dispatch, when this attempt has had no effect.
   * After dispatch, return an unknown receipt if acceptance cannot be confirmed.
   * A busy retry cannot rule out delivery of a previous attempt with the same id.
   */
  send(native: NativeRef, input: OA.SendInput, id: OA.MessageId, signal: AbortSignal): Promise<OA.SendReceipt>
  respond(native: NativeRef, request: OA.RequestId, answer: OA.Answer, signal: AbortSignal): Promise<void>
  cancel(native: NativeRef, signal: AbortSignal): Promise<void>
  /** The rest is optional: a provider offers a capability only with the method behind it. */
  configure?(native: NativeRef, change: OA.ConfigChange, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  withdraw?(native: NativeRef, id: OA.MessageId, signal: AbortSignal): Promise<void>
  promote?(native: NativeRef, id: OA.MessageId, how: Exclude<OA.WhenBusy, 'queue'>, signal: AbortSignal): Promise<void>
  retry?(native: NativeRef, signal: AbortSignal): Promise<void>
  /** Whether the agent ever took the message. `not-delivered` needs evidence that it cannot arrive later. */
  reconcile?(native: NativeRef, id: OA.MessageId, signal: AbortSignal): Promise<OA.Reconciled>
  rewind?(native: NativeRef, input: OA.RewindInput, signal: AbortSignal): Promise<void>
  shell?(native: NativeRef, input: OA.ShellInput, signal: AbortSignal): Promise<void>
  addDirectory?(native: NativeRef, path: string, signal: AbortSignal): Promise<void>
  aside?(native: NativeRef, question: string, signal: AbortSignal): AsyncIterable<string>
  followTask?(native: NativeRef, task: OA.TaskId, from: OA.Cursor | undefined, signal: AbortSignal): AsyncIterable<OA.ConversationFrame>
  stopTask?(native: NativeRef, task: OA.TaskId, signal: AbortSignal): Promise<void>
  moveToBackground?(native: NativeRef, toolCallId: string, signal: AbortSignal): Promise<void>
  loginMcp?(native: NativeRef, server: string, signal: AbortSignal): Promise<{ readonly url: string }>
  reconnectMcp?(native: NativeRef, server: string, signal: AbortSignal): Promise<void>
  toggleMcp?(native: NativeRef, server: string, enabled: boolean, signal: AbortSignal): Promise<void>
}

/** Directory actions forwarded after resolving Session ownership. */
export type Mutation =
  | { kind: 'rename'; title: string }
  | { kind: 'archive' | 'unarchive' | 'mark-read' }

/** One registration supplies discovery, Session updates and optional messaging. */
export interface AgentProvider {
  readonly key: ProviderKey
  readonly instance: InstanceId
  readonly agentIds: readonly OA.AgentId[]
  readonly presentation: 'embedded' | 'public'
  readonly channel?: SessionChannel
  catalog(query: OA.CatalogQuery, signal: AbortSignal): AsyncIterable<ReportFrame>
  refresh(query: OA.CatalogQuery, signal: AbortSignal): Promise<void>
  sessions(signal: AbortSignal): AsyncIterable<NativeFrame>
  /**
   * Report busy only if preflight refused creation without any side effect.
   * The directory may withdraw the reservation. If creation might have taken
   * effect, report unknown-result so the original identity can be reconciled.
   */
  create(request: Reservation, signal: AbortSignal): Promise<NativeSession>
  /** After binding, read the actual selections, apply only missing choices and return the confirmed Session. */
  configure?(native: NativeRef, input: OA.CreateInput, signal: AbortSignal): Promise<NativeSession>
  mutate(native: NativeRef, command: Mutation, signal: AbortSignal): Promise<void>
  options?(query: OA.OptionsQuery, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  commands?(query: OA.CommandsQuery, signal: AbortSignal): Promise<readonly OA.Command[]>
  limits?(query: OA.LimitsQuery, signal: AbortSignal): Promise<readonly OA.AccountLimit[]>
  hooks?(query: OA.RulesQuery, signal: AbortSignal): Promise<readonly OA.HookEntry[]>
  rules?(query: OA.RulesQuery, signal: AbortSignal): Promise<readonly OA.PermissionRule[]>
  addRule?(query: OA.RulesQuery, rule: OA.PermissionRule, signal: AbortSignal): Promise<readonly OA.PermissionRule[]>
  removeRule?(query: OA.RulesQuery, rule: OA.PermissionRule, signal: AbortSignal): Promise<readonly OA.PermissionRule[]>
  importable?(query: OA.ImportableQuery, signal: AbortSignal): Promise<readonly OA.ImportableSession[]>
  /** Take over a Session made elsewhere, claiming the proposed id. */
  import?(input: OA.ImportInput, proposedId: OaSessionId, signal: AbortSignal): Promise<NativeSession>
}

/** Registration returns a disposer scoped to that registration. */
export interface ProviderRegistry {
  register(provider: AgentProvider): () => void
}

/** Resolves ownership without revealing a native Session id to the browser. */
export interface EmbeddedClaim {
  resolve(ref: OA.SessionRef, signal: AbortSignal): Promise<'mine' | 'not-mine'>
}

/** Host services shared with providers and the embedded conversation owner. */
export interface Directory {
  readonly catalog: OA.AgentCatalog
  readonly index: OA.SessionIndex
  readonly conversation: OA.Conversation
  readonly registry: ProviderRegistry
  readonly claim: EmbeddedClaim
}

/** The workspace owns activity inspection and shutdown across all providers. */
export type { Activity, ActivityRegistry, ActivitySource, ShutdownReason, StopResult } from '@deepseek-ai/dsh-workspace'

/** Runtime state with a generation only while connected. */
export type Health =
  | { state: 'idle' | 'starting' | 'stopping' }
  | { state: 'online'; generation: number }
  | { state: 'offline' | 'pending-cleanup'; reason: string }
