/**
 * Host registration, native Session routing and lifecycle types.
 * @module @openatelier/agent-contracts/host
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type * as ACP from '@agentclientprotocol/sdk'
import type { AgentExtensions, McpServerId, PartSupport, PluginContents, PluginId } from './extensions.ts'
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
export type NativeSession = Omit<OA.SessionEntry, 'ref' | 'undelivered' | 'parent' | 'origin' | 'problem'> & {
  /** The one problem only the provider can see. */
  readonly problem?: Extract<OA.SessionEntry['problem'], 'supplier-removed'>
  readonly native: NativeRef
  readonly claimedId?: OaSessionId
}

/** Provider changes before directory id resolution. */
export type NativeFrame = OA.Change<NativeSession, NativeRef>

/** What a new Session continues: another Session, possibly of another provider, or one the agent made elsewhere. */
export type NativeOrigin =
  | { readonly kind: 'session'; readonly native: NativeRef; readonly until?: OA.MessageId }
  | { readonly kind: 'import'; readonly key: string }

/** What a Session was created to carry, by id. The provider keeps it with the Session. */
export interface Carried {
  readonly pluginIds: readonly PluginId[]
  readonly mcpServerIds: readonly McpServerId[]
}

/** A plugin a Session was created with. `directory` holds the copy to load, and is absent when it must not be loaded. */
export interface CarriedPlugin {
  readonly id: PluginId
  readonly name: string
  readonly contents: PluginContents
  readonly enabled: boolean
  readonly directory?: string
}

/** An MCP server as an agent takes it. `server` is absent when it is turned off or a secret of it is no longer stored. */
export interface CarriedServer {
  readonly id: McpServerId
  readonly name: string
  readonly enabled: boolean
  readonly server?: ACP.McpServer
}

/**
 * What the ids stand for now. Server variables hold credentials: they go to the agent only, never to a log, an index, a
 * file or an error.
 */
export interface Resources {
  readonly plugins: readonly CarriedPlugin[]
  readonly mcpServers: readonly CarriedServer[]
  /** Instructions given to every agent, empty when unset. */
  readonly instructions: string
}

/**
 * Keeps on this Host the conversation a new Session goes on from, as text, from creation until its first message takes it
 * along. The earlier Session may be taken back or be gone by then.
 */
export interface EarlierConversations {
  keep(id: OaSessionId, text: string): Promise<void>
  read(id: OaSessionId): Promise<string | undefined>
  drop(id: OaSessionId): Promise<void>
}

/** Resolves what a Session carries, before each start of its agent. An id that was removed is left out. */
export interface ResourceSource {
  resolve(carried: Carried): Promise<Resources>
  readonly earlier: EarlierConversations
  /** Asked before each start as well, since an agent may take more from around its directory than when it was created. */
  readonly trust: TrustedDirectories
}

/** MCP settings for the Session being launched, never persisted. */
export interface DelegationLaunch {
  launch(id: string): { url: string; headers: Record<string, string> }
}

/** What the directory settled for a new Session. */
export interface SessionResources {
  readonly carried: Carried
  readonly origin?: NativeOrigin
}

/** What a provider knows of an agent. Its name, icon and place come from the Host's configuration. */
export type AgentReport = Omit<OA.AgentEntry, 'label' | 'icon' | 'order' | 'embedded'>

/** Agent reports keyed by logical agent id. */
export type ReportFrame = OA.Change<AgentReport, OA.AgentId>

/** Proposed binding persisted before calling the provider. */
export interface Reservation {
  readonly input: OA.CreateInput
  readonly proposedId: OaSessionId
  readonly resources: SessionResources
}

/** A message as a provider is given it. */
export interface Delivery extends Omit<OA.SendInput, 'whenBusy' | 'from'> {
  readonly whenBusy?: Exclude<OA.WhenBusy, 'queue'>
}

/** Optional public conversation transport for one provider. */
export interface SessionChannel {
  follow(native: NativeRef, from: OA.Cursor | undefined, signal: AbortSignal): AsyncIterable<OA.ConversationFrame>
  /**
   * Report busy only before dispatch, when this attempt has had no effect.
   * After dispatch, return an unknown receipt if acceptance cannot be confirmed.
   * A busy retry cannot rule out delivery of a previous attempt with the same id.
   * The directory keeps the queue, so without `whenBusy` a message is refused as busy while a turn runs.
   */
  send(native: NativeRef, input: Delivery, id: OA.MessageId, signal: AbortSignal): Promise<OA.SendReceipt>
  respond(native: NativeRef, request: OA.RequestId, answer: OA.Answer, signal: AbortSignal): Promise<OA.Responded>
  cancel(native: NativeRef, signal: AbortSignal): Promise<void>
  /** The rest is optional: a provider offers a capability only with the method behind it. */
  configure?(native: NativeRef, change: OA.ConfigChange, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  /** Whether the agent takes the message during a turn although it was to wait, such as a command about the turn itself. */
  joinsTurn?(prompt: readonly OA.PromptBlock[]): boolean
  /** Whether the agent ever took the message. `not-delivered` needs evidence that it cannot arrive later. */
  reconcile?(native: NativeRef, id: OA.MessageId, signal: AbortSignal): Promise<OA.Reconciled>
  rewind?(native: NativeRef, input: OA.RewindInput, signal: AbortSignal): Promise<void>
  addDirectory?(native: NativeRef, path: string, signal: AbortSignal): Promise<void>
  earlier?(native: NativeRef, before: OA.ItemId, signal: AbortSignal): Promise<OA.EarlierPage>
  search?(native: NativeRef, input: OA.SearchInput, signal: AbortSignal): Promise<OA.SearchPage>
  followTask?(native: NativeRef, task: OA.TaskId, from: OA.Cursor | undefined, signal: AbortSignal): AsyncIterable<OA.ConversationFrame>
  stopTask?(native: NativeRef, task: OA.TaskId, signal: AbortSignal): Promise<void>
  archiveTask?(native: NativeRef, task: OA.TaskId, signal: AbortSignal): Promise<void>
}

/** Session actions, including changes local to the directory. */
export type Mutation = ProviderMutation | { kind: 'detach' }

/** Changes made by the provider itself. */
export type ProviderMutation =
  | { kind: 'rename'; title: string }
  | { kind: 'archive' | 'unarchive' | 'mark-read' }

/** What an agent's own files say about a directory. They are only read. */
export interface DirectoryReport extends Pick<OA.DirectoryTrust, 'runs' | 'plugins' | 'widens' | 'unreadable'> {
  /** Directories the user already trusted in the agent's own interface. */
  readonly trusted: readonly string[]
  /**
   * Real paths of the directories, the one asked about and those above it, that hold files the agent takes when it starts
   * there. One that holds none is left out, so that it is new once it does.
   */
  readonly layers: readonly string[]
}

/** What the user trusts, with the directories above that an agent took files from when the user was asked. */
export interface TrustedDirectories {
  /**
   * @returns Whether the user's trust covers a directory for an agent as the report has it. A directory above is only
   * covered when the user was shown it for this very agent.
   */
  covers(agentId: OA.AgentId, directory: string, report: Pick<DirectoryReport, 'trusted' | 'layers'>): boolean
}

/** One registration supplies discovery, Session updates and optional messaging. */
export interface AgentProvider {
  readonly key: ProviderKey
  readonly instance: InstanceId
  readonly agentIds: readonly OA.AgentId[]
  readonly presentation: 'embedded' | 'public'
  readonly channel?: SessionChannel
  /** The parts of an agent plugin its agents take. Absent when they take none. */
  readonly pluginParts?: readonly PartSupport[]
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
  mutate(native: NativeRef, command: ProviderMutation, signal: AbortSignal): Promise<void>
  /**
   * Present when the agent runs hooks or MCP servers a directory brings. The directory then asks the user before the
   * provider is asked to start anything there. The connection is the one a new Session starts on when undefined.
   */
  inspectDirectory?(cwd: string, supplierId: OA.SupplierId | undefined, signal: AbortSignal): Promise<DirectoryReport>
  /** Starts looking again at what was wrong with its connections (`AgentCatalog.recheck`). */
  recheck?(): void
  options?(query: OA.OptionsQuery, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  commands?(query: OA.CommandsQuery, signal: AbortSignal): Promise<readonly OA.Command[]>
  limits?(query: OA.LimitsQuery, signal: AbortSignal): Promise<readonly OA.AccountLimit[]>
  /** Sessions the agent made elsewhere. One of them is taken over by `create`, with its key as the origin. */
  importable?(query: OA.ImportableQuery, signal: AbortSignal): Promise<readonly OA.ImportableSession[]>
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
  /** Host-only operations with authenticated message and Session origins. */
  readonly delegation: Pick<OA.Conversation, 'create'> & {
    /** A reserved id lets the Host persist a wait before handing over the message. */
    send(ref: OA.SessionRef, input: OA.SendInput & { reservedId?: OA.MessageId }, signal: AbortSignal): Promise<OA.SendReceipt>
    /** A prior accepted or queued update must not start another turn on recovery. */
    accepted(ref: OA.SessionRef, operation: OA.OperationId): boolean
    /** The CLI may initialize MCP before its provider returns the new Session. */
    opening(id: string): boolean
  }
  readonly catalog: OA.AgentCatalog
  readonly index: OA.SessionIndex
  readonly conversation: OA.Conversation
  readonly extensions: AgentExtensions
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
