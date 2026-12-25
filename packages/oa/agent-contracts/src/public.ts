/**
 * Agent catalog, Session index and conversation types shared by Host and browser.
 * @module @openatelier/agent-contracts/public
 */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type * as ACP from '@agentclientprotocol/sdk'
import type { McpServerId, PartSupport, PluginId } from './extensions.ts'
import type { OaSessionId } from './ids.ts'

/** Identifies the Host that owns the directory. */
export type HostId = Branded<'openatelier.hostId'>

/** Stable logical agent identifier within a Host. */
export type AgentId = Branded<'openatelier.agentId'>

/** Client retry key for a single create or send operation. */
export type OperationId = Branded<'openatelier.operationId'>

/** Opaque continuation position in one conversation. */
export type Cursor = Branded<'openatelier.cursor'>

/** Stable row identity across updates and retirement. */
export type ItemId = Branded<'openatelier.itemId'>

/** Identifies a message across delivery and streamed chunks. */
export type MessageId = Branded<'openatelier.messageId'>

/** Identifies one pending interaction in a Session. */
export type RequestId = Branded<'openatelier.requestId'>

/** Groups the rows produced during a turn. */
export type TurnId = Branded<'openatelier.turnId'>

/** Identifies a connection configured for one agent, such as its own sign-in or a relay. */
export type SupplierId = Branded<'openatelier.supplierId'>

/** Identifies a part of a conversation that ran on one agent. It is no other part's, on the whole Host, and never changes. */
export type SegmentId = Branded<'openatelier.segmentId'>

/** Identifies a subagent or background command within one Session. */
export type TaskId = Branded<'openatelier.taskId'>

/** A Session is addressed by its owning Host and its OpenAtelier identifier. */
export interface SessionRef { readonly hostId: HostId; readonly id: OaSessionId }

/** Local Host description supplied to the directory until the hosts package owns this declaration. */
export interface HostEntry {
  readonly id: HostId
  readonly name: string
  readonly isLocal: boolean
  readonly online: boolean
}

/** A selectable option whose id is independent of the displayed label. */
export interface Choice { readonly id: string; readonly label: string; readonly description: string }

/**
 * Discovery state independent of account access. `not-connected`: the Host is configured to offer the agent, but
 * nothing installed here can run it.
 */
export type Availability = 'loading' | 'ready' | 'not-connected' | 'not-installed' | 'disabled' | 'unreachable' | 'error'

/**
 * Account access reported for the selected working directory. `signed-out`: the agent finds no sign-in, but may still run, as
 * on a key of a project's settings; the user is told and nothing is held back.
 */
export type Login = 'checking' | 'authenticated' | 'signed-out' | 'unknown' | 'not-applicable'

/** A model and the thinking levels it offers, from the least to the most. */
export interface ModelEntry extends Choice {
  readonly strengths: readonly Choice[]
  readonly defaultStrengthId?: string
  /** Tokens a conversation on it may hold, as the user wrote it for this connection. */
  readonly contextWindow?: number
}

/**
 * How much a mode lets the agent do without the user, the same four levels for every agent, the most cautious first:
 * `ask-always` asks before anything is changed, `ask-beyond-workspace` leaves work in the directory of the Session to the
 * agent, `reviewed` has another model decide in the user's place, and `never-ask` asks for nothing.
 */
export type ModeLevel = 'ask-always' | 'ask-beyond-workspace' | 'reviewed' | 'never-ask'

/**
 * How a mode keeps to its level, since agents of one level still differ. The interface has the words for each.
 *
 * - `asks-before-changes`: asks before each change of a file, each command that is not known to only read, each file read
 *   outside the directory and each search of the web.
 * - `asks-to-leave-read-only`: asks before each change of a file. Commands run in a sandbox that can only read, without
 *   network, and the agent asks to run one outside it. Reading any file and searching the web is not asked about.
 * - `edits-unasked`: changes files in the directory without asking, also with plain commands on files such as `touch`, and asks
 *   before other commands.
 * - `works-in-sandbox`: changes files and runs commands without asking in a sandbox that can write in the directory only,
 *   without network, and asks to leave it.
 * - `model-reviews`: another model decides about every step the user would be asked about.
 * - `model-reviews-leaving-sandbox`: `works-in-sandbox`, where another model decides about leaving the sandbox.
 * - `unrestricted`: asks for nothing, with no sandbox around it.
 */
export type ModePractice = 'asks-before-changes' | 'asks-to-leave-read-only' | 'edits-unasked' | 'works-in-sandbox'
  | 'model-reviews' | 'model-reviews-leaving-sandbox' | 'unrestricted'

/** A mode the agent runs in. */
export interface ModeEntry extends Choice {
  /**
   * What the interface names and explains the mode by, in place of `label` and `description`, which are the agent's own.
   * Absent for a mode nothing is known of, and for an agent with levels of its own.
   */
  readonly standing?: { readonly level: ModeLevel; readonly practice: ModePractice }
  /** The agent acts without asking the user, or may, so the user confirms the choice first. */
  readonly unattended: boolean
}

/**
 * What keeps a connection from being started that runs on an organization of its command. `organization-unknown`,
 * `organization-revoked`: the command has no such organization, or may no longer use it. `organization-moved`: it keeps it
 * elsewhere since a moment ago, so the next try finds it. `command-outdated`: it is too old to be started on one organization.
 */
export type ConnectionObstacle = 'organization-unknown' | 'organization-revoked' | 'organization-moved' | 'command-outdated'

/** One connection of an agent. Its address and credentials never reach the browser. */
export interface SupplierEntry {
  readonly id: SupplierId
  readonly label: string
  /** Uses the agent's own sign-in and settings, with nothing configured in OpenAtelier. */
  readonly official: boolean
  readonly status: 'ready' | 'unavailable'
  /**
   * What may keep it from working, as last looked at. It holds no message back: what a message comes to is told in the
   * conversation. `key-missing`: no key is stored for it. `command-failed`: its own command did not answer when it was
   * asked, which a Session can still try. `directory-mismatch`: that command uses another configuration directory than the
   * deployment names, so what is read from there is not what it goes by. `misconfigured`: its settings cannot be used as they
   * are written, so nothing runs on it; the other connections are not touched by that. The others
   * are told at {@link ConnectionObstacle}.
   */
  readonly problem?: 'signed-out' | 'key-missing' | 'command-failed' | 'directory-mismatch' | 'misconfigured'
    | Exclude<ConnectionObstacle, 'organization-moved'>
  /** Not to be offered to a new conversation. One that is on it goes on. */
  readonly unlisted?: true
  /**
   * The line that signs in to the account it runs on, for the user to submit at a shell's prompt; it holds no key. Absent
   * where it is not certain that the line reaches that account, and for a connection that runs on a key.
   */
  readonly signIn?: string
  /** Version of the command it starts, for a connection with a command of its own. */
  readonly version?: string
  /** Definitions a new Session can start as on it, in place of `AgentEntry.personas`, when it keeps its own. */
  readonly personas?: readonly PersonaEntry[]
  readonly models: readonly ModelEntry[]
  readonly defaultModelId?: string
  /** Every model the agent reports for its own account, where the user picked the ones in `models`. */
  readonly reportedModels?: readonly ModelEntry[]
}

/** Input an agent takes beyond text. An absent or false field must not be offered. */
export interface AgentInputs {
  /** ACP prompt capabilities: image blocks, and embedded resources such as a selection of code. */
  readonly prompt: { readonly image?: boolean; readonly embeddedContext?: boolean }
  /** What the images of one message may be, for an agent that takes them. */
  readonly images?: { readonly mediaTypes: readonly string[]; readonly maxCount: number; readonly maxBytes: number }
  /** Transports of MCP servers a new Session can be given. */
  readonly mcp: { readonly stdio?: boolean; readonly http?: boolean; readonly sse?: boolean }
  /** Whether a new Session can be given single skills OpenAtelier keeps. No provider does so yet. */
  readonly skills?: true
  /** Parts of an agent plugin the agent takes, with the reason for each one it does not. */
  readonly plugins: readonly PartSupport[]
  /** Whether a new Session can be given models to go on with while its own is busy or unavailable. */
  readonly fallbackModels?: true
}

/** A definition a new Session can start as. */
export interface PersonaEntry extends Choice {
  /**
   * The mode its own file asks for, as the file has it, so it may be none of `modes`. A Session started as this agent does
   * not take it: it starts in the mode chosen for it, and shows that one.
   */
  readonly fileModeId?: string
  /**
   * Any Session can hand work to this agent as a subagent, which may then do without asking what the Session itself would
   * ask for. To be shown wherever it is offered.
   */
  readonly mayActUnasked?: true
}
/**
 * Why the background process of an agent cannot be reached. A refresh tries again. `leaving`: an earlier one of the same data
 * directory has not ended yet, which it does within a minute. `not-ours`: what is in that directory was not made by this
 * installation, so it was left alone. `failed`: it did not start or did not answer.
 */
export type Unreachable = 'leaving' | 'not-ours' | 'failed'

/** Options and capabilities currently available for creation. */
export interface AgentEntry {
  readonly hostId: HostId
  readonly id: AgentId
  /** Position among the Host's agents, from its configuration. */
  readonly order: number
  /** May be empty while loading. Render the localized loading state from availability. */
  readonly label: string
  readonly icon?: string
  /** The user turned it off: new Sessions are not offered it, and the ones it has go on. */
  readonly unlisted?: true
  /** The user removed it: nothing starts with it, and it is only told of for the Sessions it has, which can be read. */
  readonly removed?: true
  readonly availability: Availability
  readonly version?: string
  /** Why it is `unreachable`, once an attempt to reach it failed. */
  readonly unreachable?: Unreachable
  readonly login: Login
  readonly detail?: string
  /** In the order the user gave them. */
  readonly suppliers: readonly SupplierEntry[]
  /** What the connections were called that the user removed, by their id, to name the one an earlier Session was on. */
  readonly formerSuppliers?: Readonly<Record<string, string>>
  readonly modes: readonly ModeEntry[]
  readonly defaults: {
    readonly supplierId?: SupplierId
    /**
     * The deployment chose `supplierId`: every new Session starts on it, whatever was used last, and also while something is
     * wrong with it, so none runs on another account unnoticed. Absent while it is not known yet whether it did.
     */
    readonly isSupplierSet?: boolean
    readonly modeId?: string
  }
  readonly inputs: AgentInputs
  /**
   * Definitions of the user and the directory that a new Session can start as, with instructions and tools of their own.
   * Absent when there are none. A refresh reads them again.
   */
  readonly personas?: readonly PersonaEntry[]
  /**
   * The models the agent reports, for one that runs only on connections the user adds. One with an account of its own has them
   * there (`SupplierEntry.reportedModels`, or `models`).
   */
  readonly reportedModels?: readonly ModelEntry[]
  /** Settings files the agent could not read, whose settings do not apply. */
  readonly settingsProblems?: readonly { readonly path: string; readonly message: string }[]
  readonly capabilities: readonly Capability[]
}

/**
 * An absent capability must not be offered to the user. On an agent it says what its Sessions can do at all; on a
 * Session, what this one can do now, so `steer` appears only while a turn runs.
 *
 * - `configure`: change a config option of an open Session.
 * - `move`: go on with another agent, or on a connection `configure` does not offer, by a message with `SendInput.to`.
 * - `steer`, `queue`, `interrupt`: accepted values of `SendInput.whenBusy`. `queue` also covers withdrawing and
 *   promoting a queued message, so a Session keeps it between turns.
 * - `reconcile`: ask about a message whose delivery is unknown.
 * - `add-directory`: give an open Session another directory.
 * - `rewind-conversation`, `rewind-files`: go back to an earlier message. A Session with both offers all three scopes.
 * - `fork`: a new Session of the same agent from an earlier message. `carry-in`: a new Session of this agent can
 *   continue the conversation of another agent, except one with a conversation view of its own. Both hand the earlier
 *   conversation to the agent as text with its first message. `import`: take over a Session made in a terminal.
 * - `limits`: the account's allowances can be read from the catalog.
 * - `earlier`: load history before the window. `search`: find text in the whole history.
 * - `follow-task`, `stop-task`, `archive-task`: read, stop or put away one subagent or background command.
 */
export type Capability = 'create' | 'send' | 'follow' | 'cancel' | 'respond'
  | 'rename' | 'archive' | 'unarchive' | 'mark-read'
  | 'configure' | 'move' | 'steer' | 'queue' | 'interrupt' | 'reconcile'
  | 'add-directory' | 'rewind-conversation' | 'rewind-files' | 'fork' | 'carry-in' | 'import'
  | 'limits' | 'earlier' | 'search' | 'follow-task' | 'stop-task' | 'archive-task'

/** An earlier conversation a Session continues. `until` is the last user message kept, all of them when absent. */
export interface Origin { readonly ref: SessionRef; readonly until?: MessageId }

/** An agent with a connection and a model of it. `supplierId` is absent where the agent tells none. */
export interface Seat { readonly agentId: AgentId; readonly supplierId?: SupplierId; readonly modelId?: string }

/**
 * A part of a conversation that ran in one Session of an agent's own. A conversation that moves to another agent, or to a
 * connection that keeps its Sessions elsewhere, begins another one, also when it moves back.
 */
export interface Segment {
  readonly id: SegmentId
  readonly agentId: AgentId
  /**
   * The connections it was on and since when, in milliseconds since the epoch, the present one last. Never empty. It can go
   * from one to another within the segment where both keep their Sessions in one place.
   */
  readonly suppliers: readonly { readonly supplierId: SupplierId; readonly since: number }[]
  /** The model it ended on, or is on now. */
  readonly modelId?: string
  /** When the user sent it a message last. Absent before the first one: its agent has recorded nothing then. */
  readonly lastPromptAt?: number
  /** Absent for the present one. */
  readonly endedAt?: number
}

/** Directory view of a Session, including the actions currently available. */
export interface SessionEntry {
  /** The Session that opened this one. Absent for a root or after detaching it. */
  readonly parent?: SessionRef
  readonly ref: SessionRef
  readonly agentId: AgentId
  readonly title: string
  readonly cwd: string
  /** Moves with everything about the Session: its turns, a new name, a changed setting. */
  readonly updatedAt: number
  /** When the user last sent it a message, or when it was made while none was sent. Absent when its agent does not tell. */
  readonly lastPromptAt?: number
  readonly archived: boolean
  readonly unread: boolean
  readonly reachable: boolean
  readonly status: 'idle' | 'running' | 'needs-input' | 'error' | 'closed'
  readonly supplierId?: SupplierId
  readonly modelId?: string
  readonly modeId?: string
  /** In their order, the present one last. More than one once the conversation has moved. Absent when its agent tells none. */
  readonly segments?: readonly Segment[]
  readonly origin?: Origin
  /** Set while a message's delivery is unknown. Other messages wait until it is sent again or reconciled. */
  readonly undelivered?: OperationId
  /** Why the Session cannot be written to although its history stays. */
  readonly problem?: 'agent-removed' | 'agent-not-connected' | 'supplier-removed'
  readonly recovery: 'ready' | 'requires-resume' | 'history-only' | 'unknown'
  readonly actions: readonly Capability[]
  readonly detail?: string
}

/** Replace the local view on a baseline, then apply changes by key. */
export type Change<T, K> =
  | { readonly kind: 'baseline'; readonly entries: readonly T[] }
  | { readonly kind: 'upsert'; readonly entry: T }
  | { readonly kind: 'remove'; readonly key: K }

/** Select agents for a Host and optionally a working directory. */
export interface CatalogQuery { readonly hostId: HostId; readonly cwd?: string }

/** Ask once. The answer waits until the agent named is known in the directory; any other may still be `loading`. */
export interface ListQuery extends CatalogQuery { readonly agentId?: AgentId }

/** Restrict the Session view to a Host and matching filters. */
export interface IndexQuery {
  readonly hostId: HostId
  readonly cwd?: string
  readonly agentId?: AgentId
  readonly query?: string
  readonly archived?: boolean
}

/** Agent changes keyed by logical agent id. */
export type CatalogFrame = Change<AgentEntry, AgentId>

/** Session changes keyed by the full reference. */
export type IndexFrame = Change<SessionEntry, SessionRef>

/** One value of a select option. */
export interface ConfigValue { readonly value: string; readonly name: string; readonly description: string }

/**
 * An ACP `SessionConfigOption`: a switch or a list the agent describes itself. The interface places the known
 * categories and draws any other option by its type, never by its id.
 */
export type ConfigOption = {
  readonly id: string
  readonly name: string
  readonly description: string
  /**
   * The values of a `mode` option are ids of `AgentEntry.modes`. `planning` is a boolean beside the mode, the same for
   * every agent: while it is on, the agent plans first and changes nothing until the user approves the plan, and `mode` is
   * the one chosen for afterwards. The last three are OpenAtelier's own. Absent for an agent's own switches.
   */
  readonly category?: 'mode' | 'model' | 'thought_level' | 'speed' | 'planning' | 'supplier' | 'fallback_model' | 'main_agent'
} & (
  | { readonly type: 'select'; readonly currentValue: string; readonly options: readonly ConfigValue[] }
  | { readonly type: 'boolean'; readonly currentValue: boolean }
)

/** A new value for one config option, of the option's own type. */
export interface ConfigChange { readonly configId: string; readonly value: string | boolean }

/** The agent's own switches depend on the connection and model chosen so far. */
export interface OptionsQuery extends CatalogQuery {
  readonly agentId: AgentId
  readonly supplierId?: SupplierId
  readonly modelId?: string
}

/**
 * What OpenAtelier does itself for a command an agent only offers in its own terminal interface, or does better. A
 * provider lists one only when it can do its part. `model`, `effort`, `speed` and `mode` open the config option of that
 * category, `plan` turns the `planning` option on, and what follows the command is the value or the message.
 */
export type CommandAction = 'new-session' | 'resume' | 'rewind' | 'fork' | 'close' | 'rename'
  | 'model' | 'effort' | 'speed' | 'mode' | 'plan' | 'add-directory' | 'plugins' | 'skills' | 'memory' | 'tasks' | 'export' | 'diff'

/**
 * An ACP `AvailableCommand`, offered after `/`. The list is the provider's: what the agent reports, its skills and
 * plugin commands included, and what the provider declares for it. `runner` says who carries a command out: an
 * `agent` one is sent as the text `/name input`; an `app` one names an action here and is never sent.
 */
export type Command = {
  readonly name: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly input?: { readonly hint: string }
  readonly kind: 'command' | 'skill' | 'mcp-prompt'
  /** The agent plugin that brought it. */
  readonly pluginId?: PluginId
} & (
  | { readonly runner: 'agent' }
  | { readonly runner: 'app'; readonly action: CommandAction }
)

/**
 * Commands known before a Session exists, or while its state has none because its agent is not running. Asking starts
 * the agent in the directory for as long as it takes to answer.
 */
export interface CommandsQuery extends CatalogQuery {
  readonly agentId: AgentId
  /** The connection it will run on, which may have commands and skills of its own. */
  readonly supplierId?: SupplierId
  /** Agent plugins the Session will carry, with the defaults of `CreateInput.pluginIds`. */
  readonly pluginIds?: readonly PluginId[]
}

/** How much of one allowance of the account is used, such as a five-hour or a weekly window. */
export interface AccountLimit {
  readonly name: string
  /** From 0 to 100. */
  readonly usedPercent: number
  readonly resetsAt?: number
}

/**
 * The connection whose allowances are asked about, the agent's own account unless named. No agent offers `limits` yet:
 * reading them means taking the account's token from the keychain or its file to ask the vendor, which needs the user's
 * word first.
 */
export interface LimitsQuery extends CatalogQuery { readonly agentId: AgentId; readonly supplierId?: SupplierId }

/** One agent of a Host. */
export interface AgentQuery { readonly hostId: HostId; readonly agentId: AgentId }

/** Discover agents and explicitly request a fresh probe. */
export interface AgentCatalog {
  list(query: ListQuery, signal: AbortSignal): Promise<readonly AgentEntry[]>
  follow(query: CatalogQuery, signal: AbortSignal): AsyncIterable<CatalogFrame>
  refresh(query: CatalogQuery, signal: AbortSignal): Promise<void>
  /**
   * Have what was wrong with the agent's connections looked at again, as before the user chooses one. It answers at once and
   * takes nothing out of the catalog meanwhile; what is found arrives with the catalog.
   */
  recheck(query: AgentQuery, signal: AbortSignal): Promise<void>
  /** The agent's own switches for a Session not created yet, with their defaults. */
  options(query: OptionsQuery, signal: AbortSignal): Promise<readonly ConfigOption[]>
  commands(query: CommandsQuery, signal: AbortSignal): Promise<readonly Command[]>
  limits(query: LimitsQuery, signal: AbortSignal): Promise<readonly AccountLimit[]>
}

/** A Session made outside OpenAtelier. `key` identifies it to its agent only. */
export interface ImportableSession {
  readonly agentId: AgentId
  readonly key: string
  /** The connection it was made on, and goes on with. Absent where the agent tells none. */
  readonly supplierId?: SupplierId
  readonly title: string
  readonly cwd: string
  readonly updatedAt: number
  /**
   * A terminal has it open now, as far as the agent tells. Going on here as well would mix both into one history, so the
   * user should close it there first.
   */
  readonly isOpen?: true
}

/** Sessions of the agents' own that this Host could take over, for one directory or all of them. */
export interface ImportableQuery { readonly hostId: HostId; readonly cwd?: string; readonly agentId?: AgentId }

/** A retry uses the same operation id and Session. */
export interface ImportInput {
  readonly operationId: OperationId
  readonly hostId: HostId
  readonly agentId: AgentId
  readonly key: string
  /** That of the `ImportableSession`. */
  readonly supplierId?: SupplierId
}

/** Read and manage Sessions without opening a conversation. */
export interface SessionIndex {
  list(query: IndexQuery, signal: AbortSignal): Promise<readonly SessionEntry[]>
  follow(query: IndexQuery, signal: AbortSignal): AsyncIterable<IndexFrame>
  rename(ref: SessionRef, title: string, signal: AbortSignal): Promise<void>
  archive(ref: SessionRef, signal: AbortSignal): Promise<void>
  detach(ref: SessionRef, signal: AbortSignal): Promise<void>
  unarchive(ref: SessionRef, signal: AbortSignal): Promise<void>
  markRead(ref: SessionRef, signal: AbortSignal): Promise<void>
  importable(query: ImportableQuery, signal: AbortSignal): Promise<readonly ImportableSession[]>
  import(input: ImportInput, signal: AbortSignal): Promise<SessionRef>
}

/** Reserve an empty Session with the selected creation options. */
export interface CreateInput {
  /** Only the Host may name the Session that opens this one. */
  readonly parent?: SessionRef
  readonly operationId: OperationId
  readonly hostId: HostId
  readonly agentId: AgentId
  /** The Session starts in its real path, which `SessionEntry.cwd` then says. */
  readonly cwd: string
  readonly supplierId?: SupplierId
  readonly modelId?: string
  readonly strengthId?: string
  readonly modeId?: string
  /** One of the agent's `personas`. The Session stays with it. */
  readonly personaId?: string
  /** Other models of the same connection, tried in this order while the chosen one is busy or unavailable. */
  readonly fallbackModelIds?: readonly string[]
  /** The agent's own switches, from `AgentCatalog.options`. */
  readonly config?: readonly ConfigChange[]
  /**
   * Absolute directories the agent may work in besides `cwd`. The root, the home directory and what holds it are `invalid`.
   */
  readonly directories?: readonly string[]
  /** Agent plugins to carry. Absent for every enabled one, empty for none. */
  readonly pluginIds?: readonly PluginId[]
  /** MCP servers added in OpenAtelier to carry, with the same defaults. The agent's own ones always apply. */
  readonly mcpServerIds?: readonly McpServerId[]
  /**
   * Continue an earlier conversation: a fork when it is this agent's own (`fork` on that Session), otherwise its text
   * carried over to this agent (`carry-in` on the agent).
   */
  readonly origin?: Origin
}

/** Plain text, the only content of thoughts and of a prompt that needs no other capability. */
export type TextBlock = Pick<Extract<ACP.ContentBlock, { type: 'text' }>, 'type' | 'text'>

/** An image given inline, base64 encoded. */
export type ImageBlock = Pick<Extract<ACP.ContentBlock, { type: 'image' }>, 'type' | 'data' | 'mimeType'>

/**
 * A file or directory of the Host, by `file:` address. One whose `mimeType` is an image's stands for an image of the
 * conversation, whose content `Conversation.image` gives.
 */
export type LinkBlock = Pick<Extract<ACP.ContentBlock, { type: 'resource_link' }>, 'type' | 'uri' | 'name'>
  & { readonly mimeType?: string }

/** Text taken from somewhere, such as lines selected in an editor. The address may carry a `#L10-L20` range. */
export interface ExcerptBlock {
  readonly type: 'resource'
  readonly resource: { readonly uri: string; readonly text: string; readonly mimeType?: string }
}

/**
 * `image` needs `inputs.prompt.image`, `resource` needs `inputs.prompt.embeddedContext`.
 */
export type PromptBlock = TextBlock | ImageBlock | LinkBlock | ExcerptBlock

/** What a message brought besides its text. */
export type Attachment = LinkBlock | ExcerptBlock

/** An agent's reply. Files and images it made are links to the Host's files. */
export type ReplyBlock = TextBlock | LinkBlock

/** What to do with a message while a turn runs. `steer` joins the turn, `interrupt` replaces it. */
export type WhenBusy = 'steer' | 'queue' | 'interrupt'

/** Where a conversation goes on: an agent, one of its connections, and what it runs with there. */
export interface Destination extends Required<Seat> {
  readonly strengthId?: string
  readonly modeId: string
}

/** A retry uses the same operation id and prompt. */
export interface SendInput {
  /** Only the Host may identify another Session as the sender. */
  readonly from?: SessionRef
  readonly operationId: OperationId
  readonly prompt: readonly PromptBlock[]
  /** Absent to refuse the message as `busy` while a turn runs. Without effect on an idle Session. */
  readonly whenBusy?: WhenBusy
  /**
   * Has the conversation go on there with this message, as the same Session. The other agent is given the latest part of the
   * conversation as text, without images and thoughts. It never cuts into a turn: while one runs only `queue` is taken. A
   * failure of code `not-switched` leaves the Session as it was, with the message undelivered; after any other the Session tells
   * in `segments` where it is.
   */
  readonly to?: Destination
}

/** An unknown delivery outcome requires reconciliation before another send. */
export interface SendReceipt {
  readonly operationId: OperationId
  readonly messageId: MessageId
  readonly status: 'accepted' | 'unknown'
  /**
   * The conversation the Session was to go on from is not there any more, so this first message went without it. The user
   * should be told.
   */
  readonly withoutOrigin?: true
}

/**
 * What became of a message whose delivery was unknown. `not-delivered` frees the Session for another message. While it
 * stays `unknown`, sending the same operation again is safe and settles it.
 */
export type Reconciled = 'accepted' | 'not-delivered' | 'unknown'

/**
 * A change to one file. A null `before` means the file is new or replaced as a whole, a null `after` that it is
 * deleted. Agents that report only a patch give `diff`, the unified hunks of this file.
 */
export type FileChange = { readonly path: string; readonly movedTo?: string } & (
  | { readonly before: string | null; readonly after: string | null }
  | { readonly diff: string }
)

/** What a tool call does, for its row and for a decision about it. */
export type Detail =
  /** `cwd` is where the command runs, only as the agent itself says it. */
  | { kind: 'exec'; command: string; cwd?: string }
  | { kind: 'read'; path: string; fromLine?: number; lineCount?: number }
  /**
   * `path` is where a search looks, absent when the agent leaves it to the Session's directory or the history does not
   * keep it. `glob` and `fileType` limit it to some of the files there.
   */
  | { kind: 'search'; where: 'files' | 'contents' | 'web'; query: string; path?: string; glob?: string; fileType?: string }
  | { kind: 'fetch'; url: string; prompt?: string }
  | { kind: 'task'; agentName: string; description: string }
  | { kind: 'files'; changes: readonly FileChange[] }
  | { kind: 'plan'; markdown: string }
  /** A tool without a view of its own. `server` names the MCP server it belongs to; `input` is its whole input as JSON. */
  | { kind: 'call'; tool: string; server?: string; input: string }
  | { kind: 'other'; description: string }

/** What a tool call gave back. */
export interface ToolOutput {
  readonly text: string
  /** The start was cut off. */
  readonly truncated: boolean
  readonly exitCode?: number
  /** Pages found, or files and images made. */
  readonly links: readonly LinkBlock[]
}

/**
 * One way to decide a request. Lasting approvals are ACP's `allow_always` with how far they reach: `session` is
 * forgotten with the Session; `project` and `user` are saved where the agent itself saves them, in the project's local
 * settings or the user's own. With `needsOwnServer` that is beside the MCP server in the agent's own settings, so for a server
 * added in OpenAtelier it would end with the Session. `rule` shows exactly what is approved from then on, and
 * `wholeTools` names the tools of which
 * it lets every call through, whatever that call does. With `modeId` the Session goes on in that
 * mode: every way to approve a plan has one, and a call may offer one that lets the like of it through.
 *
 * The first option of a request is the most cautious way to approve it, so it can be preselected. A plan can be carried out
 * in every mode the agent has; the one the Session was in before it planned is the user's own choice, so that one is
 * preselected.
 */
export type DecisionOption = Pick<ACP.PermissionOption, 'optionId' | 'name'> & (
  | { readonly kind: 'allow_once'; readonly modeId?: string }
  | { readonly kind: 'allow_always'; readonly scope: 'session' | 'project' | 'user'; readonly rule: string; readonly wholeTools?: readonly string[]; readonly needsOwnServer?: true }
  | { readonly kind: 'reject_once' }
)

/** Answer using the original question and choice ids. */
export interface Question {
  readonly id: string
  /** A few words naming the subject. */
  readonly header?: string
  readonly text: string
  readonly choices: readonly Choice[]
  readonly multiple: boolean
  readonly allowText: boolean
  /** The text is hidden while typed and never shown again. */
  readonly secret: boolean
  readonly required: boolean
}

/**
 * Something about a request that cannot be shown, which the interface says in its place before the user decides.
 * `command`, `content`, `changes`, `description`, `plan` and `input` did not reach OpenAtelier at all: what runs, what is
 * written, what an edit changes, what a tool or task does, the text of a plan, the arguments of a call. Of `changes-cut`
 * only a part did, and for `files` the changes do not say which files they are of. `server` is an MCP tool that names no
 * server. `network` is a request without a command, which most often is one to reach a host nobody names. `characters` are
 * ones that cannot be seen, look like a space in a command or a path, or change the order of what is shown; the request
 * has them written out, such as `⟨U+202E⟩`.
 * `setting` is one the interface has no words for, with its value as JSON. `request` is of a kind not known here.
 * `form` is one an MCP server has the user fill in, not a tool call; it cannot be filled in, so allowing sends it empty.
 */
export type Unshown =
  | {
    readonly kind: 'command' | 'content' | 'changes' | 'changes-cut' | 'files' | 'description' | 'plan' | 'input' | 'server' | 'network' | 'characters'
  }
  | { readonly kind: 'setting'; readonly name: string; readonly value: string }
  | { readonly kind: 'request'; readonly name: string }
  | { readonly kind: 'form'; readonly server: string }

/**
 * Why a request cannot be approved: the command shown is not the one that would run, the agent has not said yet which
 * modes a plan can go on in, or its questions cannot be shown as they were asked.
 */
export type RefusalOnly = 'command-differs' | 'modes-unknown' | 'questions-unreadable'

/**
 * Requests that still require user input. Every permission request can be approved and refused, but for `refusalOnly`.
 * One that is out of the ordinary (`outsideSandbox`, `runsInBackground`, `replacesAll`) or not shown whole (`unshown`) says
 * so, and offers a single approval only, or for a plan its most cautious mode.
 */
export type Pending =
  | {
    kind: 'permission'
    requestId: RequestId
    toolCallId: string
    detail: Detail
    /** What cannot be shown of it. Never empty. */
    unshown?: readonly Unshown[]
    /** Only refusals are offered, for this reason. */
    refusalOnly?: RefusalOnly
    /** With `command-differs`, the command that would run. */
    actualCommand?: string
    /**
     * The agent does not say where the command will run, so `Detail.cwd` is absent. The agent may have moved since the
     * Session started in `SessionEntry.cwd`, so that one is never shown as where the command runs.
     */
    directoryUnknown?: true
    /** Why the agent asks, in its own words. Not verified. */
    reason?: string
    /** Once approved the call runs outside the sandbox the agent otherwise works in, so it may reach any file and the network. */
    outsideSandbox?: true
    /** The command keeps running in the background after the call, until it ends by itself or is stopped. */
    runsInBackground?: true
    /** The edit replaces every match in the file, not only the one shown. */
    replacesAll?: true
    options: readonly DecisionOption[]
  }
  | { kind: 'question'; requestId: RequestId; toolCallId?: string; questions: readonly Question[] }

/** A response to one outstanding request. */
export type Answer =
  /** `note` tells the agent why, such as what to change in a refused plan. */
  | { kind: 'permission'; optionId: string; note?: string }
  | {
    kind: 'question'
    answers: readonly { questionId: string; choiceIds: readonly string[]; text?: string }[]
  }
  /** The user leaves a question unanswered. The agent is told so and the turn goes on. */
  | { kind: 'dismiss' }

/** What became of an answer besides the request itself. */
export interface Responded {
  /**
   * The note on a refused plan went to the agent as a message of its own, since it is not told it with the refusal,
   * and that message failed: `unknown-result` when it may have arrived. The refusal stands.
   */
  readonly noteFailed?: FailureCode
  /**
   * The plan was approved, but the agent did not get into the mode chosen for it, so it was told to stop. `modeId` is the
   * mode it is in now, absent when that is not known. Unless it `isStopped`, it goes on in that mode.
   */
  readonly modeNotSet?: { readonly modeId?: string; readonly isStopped: boolean }
}

/** Selected ACP fields with OpenAtelier message ids and tool details. */
export type PublicUpdate =
  | {
    sessionUpdate: 'user_message_chunk'
    /** Absent for a message from the user. */
    from?: SessionRef
    content: PromptBlock
    /** What was sent along. Images are links here. */
    attachments?: readonly Attachment[]
    messageId: MessageId
    /** It joined a turn already running. */
    steered?: true
  }
  | {
    sessionUpdate: 'agent_message_chunk'
    content: ReplyBlock
    messageId: MessageId
    modelId?: string
  }
  | {
    sessionUpdate: 'agent_thought_chunk'
    content: TextBlock
    messageId: MessageId
  }
  | {
    sessionUpdate: 'tool_call' | 'tool_call_update'
    toolCallId: string
    /** The tool's own name, as the agent spells it. */
    name: string
    kind: ACP.ToolKind
    status: ACP.ToolCallStatus
    detail: Detail
    output?: ToolOutput
    /** Why the call failed. */
    error?: string
    outcome?: 'denied' | 'cancelled'
    /** The call this one was made from. */
    parentToolCallId?: string
    /** The subagent or background command the call started. */
    taskId?: TaskId
  }
  | { sessionUpdate: 'plan'; entries: readonly Pick<ACP.PlanEntry, 'content' | 'priority' | 'status'>[] }
  /** The conversation so far was replaced by a summary. */
  | {
    sessionUpdate: 'compaction_update'
    compactionId: string
    status: 'in_progress' | 'completed' | 'failed' | 'cancelled'
    trigger?: 'auto' | 'manual'
    tokensBefore?: number
    tokensAfter?: number
    summary?: string
    error?: string
  }
  /** OpenAtelier's own: a command after `/` and what it answered, for one that starts no turn. */
  | { sessionUpdate: 'command_run'; name: string; input: string; status: 'in_progress' | 'completed' | 'failed'; output?: string }
  /** OpenAtelier's own: a model request failed and is made again. The agent may not count the attempts. */
  | { sessionUpdate: 'model_retry'; attempt?: number; limit?: number; retryAt?: number; reason: string }
  /**
   * OpenAtelier's own: from here on another agent, or another connection, goes on with the conversation. Either side is absent
   * where it is not known. It was given `itemCount` of the entries before, as text; `isShortened` when older ones were left out.
   */
  | { sessionUpdate: 'agent_change'; from?: Seat; to?: Seat; itemCount: number; isShortened: boolean }
  | ({ sessionUpdate: 'notice'; description?: string } & Pick<ACP.Notice, 'title'> & { severity: 'info' | 'warning' | 'error' })

/** What one turn used, as far as the agent tells, in its own rounded figures such as `12.4K`. */
export interface TurnUsage {
  readonly model?: string
  /** Input tokens that were not read from the cache. */
  readonly input: string
  readonly output: string
  /** How much of the input came from the cache, such as `93%`. */
  readonly cacheHit?: string
}

/** A visible update, interaction or terminal outcome. */
export type ConversationItem = Pending
  | { kind: 'update'; update: PublicUpdate }
  /**
   * Reported for a turn that did not run to its normal end, such as `cancelled` for one the user stopped, and as `end_turn`
   * for one that did when the agent tells what it used.
   */
  | { kind: 'turn-end'; reason: ACP.StopReason; usage?: TurnUsage }
  /** Why a turn failed: what it came from, and the agent's own words. */
  | { kind: 'error'; code: TurnFailureCode; message: string }

/** A replaceable item belonging to one turn. */
export interface Row {
  readonly id: ItemId
  readonly turn: TurnId
  /** Its place in the conversation. An update keeps it. */
  readonly order: number
  /** Milliseconds since the epoch, where the agent reports them. A row still changing has no end. */
  readonly startedAt?: number
  readonly endedAt?: number
  readonly item: ConversationItem
}

/** A message waiting for the current turn to end, in the order they will be sent. Its images are links. */
export interface QueuedMessage {
  /** The agent is being given it, so it can no longer be changed. */
  readonly isSending?: boolean
  /** The agent was given it and never answered. It is not sent again by itself, and the others wait until it is settled. */
  readonly isUnclear?: boolean
  readonly messageId: MessageId
  readonly prompt: readonly PromptBlock[]
  readonly queuedAt: number
  /** The conversation moves there with it, once its turn comes. */
  readonly to?: Destination
}

/** ACP's `usage_update`: tokens in the context, the size of the window and what the Session has cost, where known. */
export interface Usage {
  readonly used: number
  readonly size?: number
  readonly cost?: { readonly amount: number; readonly currency: string }
}

/**
 * What the agent keeps working towards, as it was set, changed, paused and ended through this Session. Whether it was
 * reached the agent does not tell, so it stays until the user ends it.
 */
export interface Goal {
  /** The name of the command that sets another one, or changes this one with `clear`, `pause` and `resume` after it. */
  readonly command: string
  readonly text: string
  readonly phase: 'active' | 'paused'
  /** Time it was active for before `since`, in milliseconds. */
  readonly usedMs: number
  /** Since when it is active, absent while it is paused. */
  readonly since?: number
  /** The agent takes `pause` and `resume`. */
  readonly canPause: boolean
}

/** A subagent or a command left running in the background. */
export interface Task {
  readonly id: TaskId
  readonly kind: 'subagent' | 'command'
  /** The subagent that started it. Absent when the Session itself did. */
  readonly parentId?: TaskId
  readonly title: string
  /**
   * More about it, in the agent's words: the kind of subagent with its model, strength and tokens, or the command `title`
   * describes. Empty when there is no more to say.
   */
  readonly detail: string
  readonly status: 'running' | 'completed' | 'failed' | 'stopped'
  readonly startedAt?: number
  readonly endedAt?: number
  /** What can be done with this one now. */
  readonly actions: readonly Extract<Capability, 'follow-task' | 'stop-task' | 'archive-task'>[]
}

/** An agent plugin this Session was created with and what became of each of its parts. */
export interface SessionPlugin {
  readonly id: PluginId
  readonly name: string
  readonly parts: readonly PartSupport[]
  /** Why the agent does not get it the next time it starts. One that runs already keeps it until then. */
  readonly problem?: 'disabled' | 'unusable'
}

/** An MCP server added in OpenAtelier that this Session was created with. */
export interface SessionMcpServer {
  readonly id: McpServerId
  readonly name: string
  /** Why the agent does not get it the next time it starts. One that runs already keeps it until then. */
  readonly problem?: 'disabled' | 'secret-missing'
}

/** What holds for the Session now, beside its history. An absent field is not reported by this agent. */
export interface SessionState {
  /** The turn running now, null between turns. Rows of any other turn are final. */
  readonly turn?: { readonly id: TurnId; readonly startedAt?: number } | null
  readonly config?: readonly ConfigOption[]
  readonly commands?: readonly Command[]
  readonly queue?: readonly QueuedMessage[]
  /** The user stopped the turn the queue waited for. It stays until another message is sent or one of it is promoted. */
  readonly queueHeld?: boolean
  /** Grows with every change of the queue. */
  readonly queueRevision?: number
  /** Why the first one could not be sent, which holds the others as a stop does. */
  readonly queueProblem?: FailureCode | undefined
  readonly usage?: Usage
  /**
   * The mode was changed while a turn runs that goes on in the one before, null when none does. `isStricter` says that the
   * one chosen asks about more than the turn does.
   */
  readonly modeWaits?: { readonly turn: TurnId; readonly isStricter: boolean } | null
  /** When the agent's goal was paused because the mode changed, null once the user has gone on. */
  readonly goalPausedAt?: number | null
  /** Null while the Session has none. */
  readonly goal?: Goal | null
  readonly tasks?: readonly Task[]
  readonly plugins?: readonly SessionPlugin[]
  /** The agent's own servers are not among them. */
  readonly mcpServers?: readonly SessionMcpServer[]
  readonly directories?: readonly string[]
  /** The definition it was started as, absent for the agent as it is. */
  readonly personaId?: string
  /** Absent as well while the Session is on another connection than the one it was created on. */
  readonly fallbackModelIds?: readonly string[]
}

/** The current history window and all outstanding requests. */
export interface Page {
  readonly state: SessionState
  readonly rows: readonly Row[]
  readonly pending: readonly Pending[]
  readonly hasEarlier: boolean
}

/** Whole turns before the window, oldest first. They no longer change. */
export interface EarlierPage { readonly rows: readonly Row[]; readonly hasEarlier: boolean }

/** Text to find in the messages of the whole history. `from` is the `next` of the answer before. */
export interface SearchInput { readonly query: string; readonly from?: number }

/** Messages that contain the text, whether or not they are in the window, each by the `Row.order` of its row. */
export interface SearchPage {
  readonly matches: readonly { readonly order: number; readonly role: 'user' | 'agent' }[]
  /** Absent when the search is complete. */
  readonly next?: number
}

/** What the user does with a waiting message: take it back, send it now or give it another place. */
export type QueueChange = { readonly messageId: MessageId } & (
  | { readonly kind: 'remove' | 'steer' }
  /** `to` counts from the first in the order the user saw, which `revision` names. */
  | { readonly kind: 'move'; readonly to: number; readonly revision: number }
)

/** Each change carries the cursor for subsequent resumption. */
export type ConversationFrame = { readonly cursor: Cursor } & (
  | { kind: 'baseline'; page: Page }
  | { kind: 'upsert'; row: Row }
  | { kind: 'retire'; id: ItemId }
  | { kind: 'pending'; requests: readonly Pending[] }
  /** Replaces the fields it carries and leaves the others. */
  | { kind: 'state'; state: SessionState }
)

/** Go back to just before a user message, which is returned to the user to edit. */
export interface RewindInput { readonly to: MessageId; readonly scope: 'conversation' | 'files' | 'both' }

/** Creation and messaging are separate operations with independent retry keys. */
export interface Conversation {
  create(input: CreateInput, signal: AbortSignal): Promise<SessionRef>
  follow(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame>
  send(ref: SessionRef, input: SendInput, signal: AbortSignal): Promise<SendReceipt>
  respond(ref: SessionRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<Responded>
  /** Stop the current turn. Queued messages stay queued. */
  cancel(ref: SessionRef, signal: AbortSignal): Promise<void>
  /** Resolves with every option, since one change may alter the others. */
  configure(ref: SessionRef, change: ConfigChange, signal: AbortSignal): Promise<readonly ConfigOption[]>
  /** `stale` when the message is being sent or no longer waits, or when the order is not the one the user saw. */
  changeQueue(ref: SessionRef, change: QueueChange, signal: AbortSignal): Promise<void>
  /** Establish what became of the message in `SessionEntry.undelivered`. */
  reconcile(ref: SessionRef, operationId: OperationId, signal: AbortSignal): Promise<Reconciled>
  rewind(ref: SessionRef, input: RewindInput, signal: AbortSignal): Promise<void>
  addDirectory(ref: SessionRef, path: string, signal: AbortSignal): Promise<void>
  /** `before` is the oldest row the reader holds, not counting `turn-end` rows. `stale` when the history was replaced since. */
  earlier(ref: SessionRef, before: ItemId, signal: AbortSignal): Promise<EarlierPage>
  search(ref: SessionRef, input: SearchInput, signal: AbortSignal): Promise<SearchPage>
  /**
   * The content of an image this conversation showed by its `file:` address: one sent with a message, or one the agent
   * put into a reply. `not-found` for anything else, and when the file is gone.
   */
  image(ref: SessionRef, uri: string, signal: AbortSignal): Promise<ImageBlock>
  /** The conversation of one subagent, or the output of one command, as rows of its own. */
  followTask(ref: SessionRef, taskId: TaskId, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame>
  stopTask(ref: SessionRef, taskId: TaskId, signal: AbortSignal): Promise<void>
  /** Put a finished subagent away. It leaves the state's list. */
  archiveTask(ref: SessionRef, taskId: TaskId, signal: AbortSignal): Promise<void>
}

/**
 * Stable failure categories shared by all three services. `message-first`: the agent goes by the mode it is told with an
 * ordinary message, and none has told it this one, so what it would do by itself has to wait. `goal-running`: it could not be
 * had to pause its goal, which would go on in the mode before, so the mode was not changed. `login-required`: no key is stored
 * for the connection. `not-switched`: the conversation did not move to the other agent and is on the one before, which was not
 * given the message. A directory change failed with the previous launch restored (directory-restored), or the agent
 * did not confirm that it could resume even with the previous launch (directory-unconfirmed).
 */
export type FailureCode = 'invalid' | 'unsupported' | 'offline' | 'not-found' | 'conflict'
  | 'directory-restored' | 'directory-unconfirmed' | 'not-switched'
  | 'stale' | 'busy' | 'message-first' | 'goal-running' | 'login-required' | 'unknown-result' | 'storage' | 'timeout' | 'cancelled'

/**
 * What a failed turn came from, as far as the agent tells; `turn-failed` where it does not. `key-refused` is the key of the
 * Session's connection, `login-required` the agent's own account. `usage-limit` is an allowance or a balance
 * used up, and the agent's words tell what brings it back; `rate-limited` passes by itself. `context-full` is a
 * conversation the model cannot take in any more until it is compacted.
 */
export type TurnFailureCode = 'login-required' | 'key-refused' | 'rate-limited' | 'usage-limit' | 'service-error' | 'timeout' | 'disconnected' | 'context-full' | 'turn-failed'

/** Public error details exclude the underlying provider exception. */
export interface Failure {
  readonly code: FailureCode
  readonly message: string
  readonly retryable: boolean
  /** Why, in words for the user, where the agent's module can tell. */
  readonly reason?: string
  /** Why the key of the connection was not handed over, so nothing was started. */
  readonly keyRisk?: KeyRisk
  /** What keeps the connection of the Session from being started. */
  readonly obstacle?: ConnectionObstacle
}

/**
 * Settings of a project that could pass on the key of the Session's connection. With one of these the connection is not used
 * there.
 */
export interface KeyRisk {
  /** Settings files that hand the agent's environment on, each with the full names of the settings that do. */
  readonly handsOn: readonly { readonly file: string; readonly settings: readonly string[] }[]
  /** Settings files that cannot be read, so it is not known whether they do. */
  readonly unreadable: readonly string[]
}
