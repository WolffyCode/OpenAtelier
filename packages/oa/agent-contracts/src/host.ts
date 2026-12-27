/**
 * Host registration, native Session routing and lifecycle types.
 * @module @openatelier/agent-contracts/host
 */
import type { RoleSeat, RoleState } from './roles.ts'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type * as ACP from '@agentclientprotocol/sdk'
import type {
  AgentExtensions, ExtensionState, MarketOrigin, McpNeed, McpServerId, McpTransport, NewerVersion, PartSupport, PluginContents, PluginId,
  SkillId,
} from './extensions.ts'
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
export type NativeSession = Omit<OA.SessionEntry, 'ref' | 'undelivered' | 'parent' | 'origin' | 'problem' | 'segments'> & {
  /** The one problem only the provider can see. */
  readonly problem?: Extract<OA.SessionEntry['problem'], 'supplier-removed'>
  readonly native: NativeRef
  readonly claimedId?: OaSessionId
  /** The agent of the same instance that opened this one, as its daemon says now. */
  readonly nativeParent?: NativeId
  /** When it was put away. Those a daemon puts away along with the one that opened them have the time of that one. */
  readonly archivedAt?: number
  readonly segments?: readonly NativeSegment[]
}

/** With all its agent needs to find its own records of it again, for one that ended. The directory keeps these to itself. */
export type NativeSegment = OA.Segment & { readonly records?: SegmentRecords }

/** Where an agent's records of an ended segment are, wherever the conversation is now and whatever became of its connection. */
export interface SegmentRecords {
  /** The agent's own ids of it. */
  readonly keys: readonly string[]
  /** The variables that said where the agent kept it then, empty for its usual place. */
  readonly places: Readonly<Record<string, string>>
}

/** Provider changes before directory id resolution. */
export type NativeFrame = OA.Change<NativeSession, NativeRef>

/** What a new Session continues: another Session, possibly of another provider, or one the agent made elsewhere. */
export type NativeOrigin =
  | { readonly kind: 'session'; readonly native: NativeRef; readonly snapshot?: string }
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
}

/** A plugin or skill a market fetched into a directory of its own, which the library copies from. */
export interface FetchedPackage {
  readonly kind: 'plugin' | 'skill'
  /** Absolute; its last part is the name of one that gives itself none. */
  readonly directory: string
  readonly market: MarketOrigin
  /** What it takes the place of. */
  readonly replaces?: PluginId | SkillId
  /** The fingerprint of a newer version the user has seen, which may run other things than the one in use. */
  readonly agreed?: string
}

/** An MCP server a market lists. */
export interface ListedServer {
  readonly market: MarketOrigin
  /** Wanted as its name; one that is taken gets a number. */
  readonly name: string
  readonly transport: McpTransport<{ readonly name: string; readonly value: string }>
  readonly needs: readonly McpNeed[]
}

/** What became of something a market handed over. */
export type Adoption =
  | { readonly kind: 'added'; readonly id: PluginId | SkillId | McpServerId }
  /** It runs, reaches or allows something else than the version in use, which stays. */
  | { readonly kind: 'differs'; readonly newer: NewerVersion }
  | { readonly kind: 'refused'; readonly why: 'name-taken' | 'too-large' | 'unusable'; readonly detail: string }

/** What is added on this Host, for the market that adds to it. Nothing it adds is turned on or run. */
export interface ExtensionLibrary {
  /** What came from markets, by the id it was added under. */
  added(): readonly { readonly id: PluginId | SkillId | McpServerId; readonly kind: 'plugin' | 'skill' | 'mcp'; readonly market: MarketOrigin }[]
  /** Everything added, and again after every change. */
  follow(signal: AbortSignal): AsyncIterable<ExtensionState>
  adoptPackage(fetched: FetchedPackage): Promise<Adoption>
  /**
   * Add a server, or put the newer version of one in its place; values the user gave stay.
   * @param agreed - the fingerprint of a newer version the user has seen.
   */
  adoptServer(server: ListedServer, replaces?: McpServerId, agreed?: string): Promise<Adoption>
}

/** What the directory settled for a new Session. */
export interface SessionResources {
  readonly carried: Carried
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

/** A message as a provider is given it. */
export type Delivery = Omit<OA.SendInput, 'to'>

/** Where a Session comes from and goes to. */
export interface Move { readonly from: OA.AgentId; readonly to: OA.Destination }

/** Optional public conversation transport for one provider. */
export interface SessionChannel {
  follow(native: NativeRef, from: OA.Cursor | undefined, signal: AbortSignal): AsyncIterable<OA.ConversationFrame>
  /**
   * Report busy only before dispatch, when this attempt has had no effect.
   * After dispatch, return an unknown receipt if acceptance cannot be confirmed.
   * A busy retry cannot rule out delivery of a previous attempt with the same id.
   * Without `whenBusy` a message is refused as busy while a turn runs. The agent's own daemon keeps those that wait.
   */
  send(native: NativeRef, input: Delivery, id: OA.MessageId, signal: AbortSignal): Promise<OA.SendReceipt>
  /**
   * Has a Session of any agent of this instance go on with the message on one of this provider's, and report it as `send`
   * does. With `not-switched` nothing has changed. It answers with the Session as it is then, whose `native` keeps its id, or
   * without one while the message waits: the Session is where it was until its turn comes.
   */
  moveHere?(
    native: NativeRef, input: Delivery, move: Move, id: OA.MessageId, signal: AbortSignal,
  ): Promise<{ readonly receipt: OA.SendReceipt; readonly session?: NativeSession }>
  withdraw?(native: NativeRef, id: OA.MessageId, signal: AbortSignal): Promise<OA.QueuedMessage>
  promote?(native: NativeRef, id: OA.MessageId, how: OA.Promotion, signal: AbortSignal): Promise<readonly OA.MessageId[]>
  respond(native: NativeRef, request: OA.RequestId, answer: OA.Answer, signal: AbortSignal): Promise<OA.Responded>
  cancel(native: NativeRef, signal: AbortSignal): Promise<void>
  /** The rest is optional: a provider offers a capability only with the method behind it. */
  applyProfile?(native: NativeRef, ref: OA.ProfileRef, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  configure?(native: NativeRef, change: OA.ConfigChange, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  /** Whether the agent ever took the message. `not-delivered` needs evidence that it cannot arrive later. */
  reconcile?(native: NativeRef, id: OA.MessageId, signal: AbortSignal): Promise<OA.Reconciled>
  rewind?(native: NativeRef, input: OA.RewindInput, signal: AbortSignal): Promise<void>
  addDirectory?(native: NativeRef, path: string, signal: AbortSignal): Promise<void>
  fork?(native: NativeRef, request: OA.ForkRequest, signal: AbortSignal): Promise<OA.ForkSnapshot>
  earlier?(native: NativeRef, before: OA.ItemId, signal: AbortSignal): Promise<OA.EarlierPage>
  search?(native: NativeRef, input: OA.SearchInput, signal: AbortSignal): Promise<OA.SearchPage>
  followTask?(native: NativeRef, task: OA.TaskId, from: OA.Cursor | undefined, signal: AbortSignal): AsyncIterable<OA.ConversationFrame>
  workspaceFiles?(native: NativeRef, signal: AbortSignal): Promise<readonly OA.WorkspaceFile[]>
  stopTask?(native: NativeRef, task: OA.TaskId, signal: AbortSignal): Promise<void>
  archiveTasks?(native: NativeRef, tasks: readonly OA.TaskId[], signal: AbortSignal): Promise<readonly OA.TaskId[]>
}

/** Changes of a Session besides its conversation. `detach` has it stand on its own, whatever its agent does meanwhile. */
export type Mutation =
  | { kind: 'rename'; title: string }
  | { kind: 'archive' | 'unarchive' | 'mark-read' | 'detach' }

/**
 * Tokens of one model call. The four do not overlap: `input` is what no cache had, and `output` has the thinking in it.
 */
export interface CallTokens {
  readonly input: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly output: number
}

/** One model call as the agent's own records tell it, with nothing of what was said in it. */
export interface ModelCall extends CallTokens {
  /** Stays the same however often the call is read, also from a copy of the records. Unique within one provider key. */
  readonly key: string
  /** When it ended, in Unix epoch milliseconds. */
  readonly at: number
  readonly modelId: string
  /** The connection it went to, when the records tell; otherwise it is the one the Session was on. */
  readonly supplierId?: OA.SupplierId
}

/**
 * Why some calls of a Session are not known. `unreadable`: the records are not written the way this version knows.
 * `forbidden`: this process may not read them. `missing`: there are none, as before the first turn, or once the agent has
 * cleared them away.
 */
export type CallGap = 'unreadable' | 'forbidden' | 'missing'

/** Some of a Session's model calls. Ones told before may come again, with the same key. */
export interface CallBatch {
  readonly calls: readonly ModelCall[]
  /** Where to go on from the next time, once the calls are kept. It stays before the first record that could not be read. */
  readonly mark: string
  readonly gap?: CallGap
}

/** Whose model calls are read: a Session's as it is now, or those of a segment that ended. */
export type CallSource =
  | { readonly kind: 'session'; readonly native: NativeRef }
  | { readonly kind: 'segment'; readonly records: SegmentRecords; readonly endedAt: number }

/** One registration supplies discovery, Session updates and optional messaging. */
export interface AgentProvider {
  /** Shared by providers using the same configuration store. */
  readonly profiles?: ProfileLibrary
  /** Identities of configured accounts, also while discovery is pending or has failed. */
  profileAccounts?(): readonly OA.ProfileAccount[]
  readonly key: ProviderKey
  readonly instance: InstanceId
  readonly agentIds: readonly OA.AgentId[]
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
  mutate(native: NativeRef, command: Mutation, signal: AbortSignal): Promise<void>
  /** Search the directory's forge with the same Host as the conversation. */
  searchForge?(cwd: string, text: string, signal: AbortSignal): Promise<OA.ForgeSearch>
  /** Upload one file to the same Host that will serve the prompt. */
  upload?(file: { fileName: string; mimeType: string; bytes: Uint8Array }, signal: AbortSignal): Promise<import('./attachments.ts').UploadedFileBlock>
  options?(query: OA.OptionsQuery, signal: AbortSignal): Promise<readonly OA.ConfigOption[]>
  commands?(query: OA.CommandsQuery, signal: AbortSignal): Promise<readonly OA.Command[]>
  limits?(query: OA.LimitsQuery, signal: AbortSignal): Promise<readonly OA.AccountLimit[]>
  /**
   * The model calls of a Session, those of its subagents included, from the agent's own records. At least one batch comes,
   * and the last one tells whether something is missing. Absent when the agent keeps no such records.
   */
  calls?(source: CallSource, mark: string | undefined, signal: AbortSignal): AsyncIterable<CallBatch>
  /** Sessions the agent made elsewhere. One of them is taken over by `create`, with its key as the origin. */
  importable?(query: OA.ImportableQuery, signal: AbortSignal): Promise<readonly OA.ImportableSession[]>
}

/** Registration returns a disposer scoped to that registration. */
export interface ProviderRegistry {
  register(provider: AgentProvider): () => void
}

/** Look up only the agent whose model selection is changing. */
export interface ProfileDirectory {
  resolve(provider: string): Promise<OA.AgentEntry>
  controls(agentId: OA.AgentId, supplierId: OA.SupplierId, modelId: string): Promise<readonly OA.ConfigOption[]>
}

/** The single launch-profile store of this Host. */
export interface ProfileLibrary {
  access(request: OA.ProfileRequest, directory: ProfileDirectory, signal: AbortSignal): Promise<readonly OA.LaunchProfile[]>
}

/** The agent roles of this Host, for whoever knows the CLIs and directories they are set for. */
export interface RoleLibrary {
  /** The roles and who has them, and again after every change. */
  follow(signal: AbortSignal): AsyncIterable<RoleState>
  /**
   * Forget what is set for CLIs and model providers that were removed.
   * @param isGone - whether one was.
   */
  forgetSeats(isGone: (seat: RoleSeat) => boolean): Promise<void>
  /** Keep directories conversations are in, in the order they are given. */
  keepDirectories(paths: readonly string[]): Promise<void>
}

/** Host services shared with providers. */
export interface Directory {
  /** Host-only: what a Session's agent recorded of its model calls. */
  readonly usage: {
    /**
     * Read one segment of a Session, each with a mark of its own. An ended one is read by its own agent, wherever the
     * conversation is now.
     * @throws `offline` while no provider serves the segment's agent, `not-found` when the Session or the segment is gone.
     */
    calls(ref: OA.SessionRef, segmentId: OA.SegmentId, mark: string | undefined, signal: AbortSignal): AsyncIterable<CallBatch>
  }
  readonly catalog: OA.AgentCatalog
  readonly index: OA.SessionIndex
  readonly conversation: OA.Conversation
  readonly extensions: AgentExtensions
  readonly registry: ProviderRegistry
}

/** The workspace owns activity inspection and shutdown across all providers. */
export type { Activity, ActivityRegistry, ActivitySource, ShutdownReason, StopResult } from '@deepseek-ai/dsh-workspace'

/** Runtime state with a generation only while connected. */
export type Health =
  | { state: 'idle' | 'starting' | 'stopping' }
  | { state: 'online'; generation: number }
  | { state: 'offline'; reason: OfflineReason }
  | { state: 'pending-cleanup'; reason: string }

/**
 * Why a runtime cannot be reached. `disconnect`: the connection dropped and is being made again. `connection`: it did
 * not start or did not answer. `leaving`: an earlier one of the same directory has not ended yet. `identity`: what runs
 * or lies in its directory is not this installation's, so it was left alone.
 */
export type OfflineReason = 'disconnect' | 'connection' | 'leaving' | 'identity'
