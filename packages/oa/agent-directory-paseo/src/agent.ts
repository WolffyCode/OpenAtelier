/** What the daemon does not know about one command-line agent. Everything else here works for all of them alike. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CallBatch, ProviderKey } from '@openatelier/agent-contracts/host'
import type { PartSupport } from '@openatelier/agent-contracts/extensions'
import type {
  AgentEntry, AgentId, AgentInputs, Command, ConfigOption, ConnectionObstacle, DecisionOption, Detail, ImportableSession,
  KeyRisk, Login, ModeEntry, ModelEntry, Pending, Question, SupplierEntry,
  SupplierId, TurnFailureCode, Unshown,
} from '@openatelier/agent-contracts/public'
import type { AgentPermissionResponse } from '@getpaseo/protocol/agent-types'
import type { AgentSnapshot, SlashCommand } from './client.ts'

/** What reading the account can find. */
export type AccountLogin = Extract<Login, 'authenticated' | 'signed-out' | 'unknown'>

/** Why a turn failed, as the daemon tells it. */
export interface TurnFailure {
  /** The agent's own code for it. */
  readonly code?: string | undefined
  readonly words: string
  /** Whether the Session runs on an account signed in to in a terminal, rather than on a key stored here. */
  readonly isOwnAccount: boolean
}

/** A request of the agent that waits for the user, as the daemon keeps it. */
export type PermissionRequest = AgentSnapshot['pendingPermissions'][number]

/** A question and the user's answer to it: the labels chosen, then any text of the user's own. */
export interface QuestionAnswer { readonly question: Question; readonly values: readonly string[] }

/** A command OpenAtelier carries out itself. */
export type AppCommand = Extract<Command, { runner: 'app' }>

/** An approval that outlasts the call: what it covers from then on and how the agent is told. */
export interface LastingApproval
  extends Pick<Extract<DecisionOption, { kind: 'allow_always' }>, 'scope' | 'rule' | 'wholeTools' | 'needsOwnServer'> {
  /** What the daemon is answered with besides that the call is allowed. */
  readonly answer: Pick<Extract<AgentPermissionResponse, { behavior: 'allow' }>, 'updatedPermissions' | 'selectedActionId'>
  /** Offered also for a call whose arguments cannot be shown: it lets the tool through whatever they are, and says so. */
  readonly holdsForAnyInput?: true
}

/** What sets an approved call apart from the agent's ordinary ones. */
export type Widening = Pick<Extract<Pending, { kind: 'permission' }>, 'outsideSandbox' | 'runsInBackground' | 'replacesAll'>

/** A command as the agent asks to run it. */
export interface RequestedCommand {
  readonly text: string
  /** How else the daemon may write the same command in its detail. */
  readonly rewritten?: string
}

/** Where a search looks and which files it takes in. */
export type SearchScope = Pick<Extract<Detail, { kind: 'search' }>, 'path' | 'glob' | 'fileType'>

/** A Session of the agent's own as the agent keeps it. `key` is its id there. */
export type KeptSession = Pick<ImportableSession, 'key' | 'title' | 'cwd' | 'updatedAt'>

/** Where an agent keeps what it recorded of a Session. */
export interface SessionRecords {
  /** The agent's own ids of it: the one it goes on under, and those it left behind when it went back. */
  readonly keys: readonly string[]
  /** The variables that say where the files are, empty for the agent's own directory. */
  readonly places: Readonly<Record<string, string>>
  readonly updatedAt: number
}

/** A command as an agent reports it. */
export type ReportedCommand = SlashCommand

/** What a connection's own command says of itself. */
export interface CommandCheck {
  readonly version?: string
  readonly problem?: Exclude<SupplierEntry['problem'], 'key-missing' | 'misconfigured'>
}

/** How the user signs in to an account of the agent in a terminal. */
export interface SignIn {
  /** The agent's command, which its own account is signed in to with. */
  readonly command: string
  /** What follows the command, also that of a connection with a command of its own. */
  readonly arguments: readonly string[]
  /**
   * Variables that say where the agent keeps the sign-in of its own account. Undefined for one the daemon starts the agent
   * without: a terminal that has it would sign in to another account.
   */
  readonly places: Readonly<Record<string, string | undefined>>
}

/** Another connection of an agent, such as a relay with its own address, key and models. */
export interface PaseoSupplier {
  readonly id: SupplierId
  readonly label: string
  readonly models: readonly ModelEntry[]
  readonly defaultModelId?: string
  /** Not offered to a new Session; one that is on it goes on. */
  readonly isUnlisted?: true
  /** Its settings cannot be used as they are written, in words for the log. Nothing starts on it. */
  readonly fault?: string
  /**
   * @param modelId The model the process starts with, for what depends on it.
   * @returns What the agent's process needs to use it, read anew each time, or undefined while no key is stored.
   */
  environment(modelId?: string): Promise<Readonly<Record<string, string>> | undefined>
  /** The command it starts in place of the agent's, with arguments that go first. It has a sign-in of its own. */
  readonly command?: readonly [string, ...string[]]
  /** The whole command that signs in to its account, where that is not `command` with the agent's own arguments. */
  readonly signIn?: readonly [string, ...string[]]
  /**
   * @param shared Variables of the agent's place, which its Sessions start with as well.
   * @returns What its own command says of itself. Present with `command`.
   */
  check?(shared: Readonly<Record<string, string>>): Promise<CommandCheck>
  /**
   * @param signal Nobody waits for them any more.
   * @returns The commands its own command has in a directory, before a Session is there. Present with
   * `command`, since the daemon asks only the command it found itself.
   */
  commandsIn?(directory: string, signal: AbortSignal): Promise<readonly ReportedCommand[]>
  /**
   * Variables, none of them secret, that say where the agent keeps the Sessions of this connection, when that is not its
   * usual place. A Session can only move between connections that keep them in the same place.
   */
  readonly places?: Readonly<Record<string, string>>
  /**
   * @returns Why the key must not be handed over for a Session in a directory: settings there that would pass it on, what
   * keeps the connection from being started, or another reason in words for the user. Undefined when nothing speaks against it.
   */
  refusalIn?(directory: string): Promise<
    { readonly reason: string } | { readonly keyRisk: KeyRisk }
    | { readonly obstacle: ConnectionObstacle; readonly signIn?: string } | undefined
  >
}

/** Where an agent is on this computer and what it starts with, on whatever connection. */
export interface AgentPlace {
  /** Absolute path of its command; the daemon looks for it when absent. */
  readonly command?: string
  /** @returns Variables every process of it starts with, unless a connection has its own, or undefined while a secret one is missing. */
  environment(): Promise<Readonly<Record<string, string>> | undefined>
  /** Where the connections without a place of their own keep their Sessions, when that is not the agent's usual place. */
  readonly places?: Readonly<Record<string, string>>
}

/** How the user wants an agent's own account offered. */
export interface OwnAccount {
  /** Its place among the connections. */
  readonly position: number
  /** Not offered to a new Session, unless it is the only connection. */
  readonly isUnlisted: boolean
  /** The models offered, the default one first; all the daemon reports when absent. */
  readonly models?: readonly OwnModel[]
  /** @returns Variables its process starts with, read anew each time, or undefined while a secret one is missing. */
  environment?(): Promise<Readonly<Record<string, string>> | undefined>
}

/** A model of the agent's own account. */
export interface OwnModel {
  readonly id: string
  /** The name shown, for a model the agent does not report. */
  readonly label?: string
  /** The levels offered; all of its own when absent. */
  readonly strengthIds?: readonly string[]
  readonly defaultStrengthId?: string
}

/** A mode of an agent whose level is known. */
export interface AgentMode extends NonNullable<ModeEntry['standing']> {
  readonly id: string
  /**
   * Set for a mode the daemon takes for a Session that is there but neither lists nor takes for a new one. The Session is
   * created in this other mode and set to its own before anything can be sent to it.
   */
  readonly createdIn?: string
}

/** One agent that runs in the private daemon. */
export interface PaseoAgent {
  /** Added only with the Host's own MCP server. */
  readonly delegationArguments?: readonly string[]
  /** The id the Host's configuration lists it under. */
  readonly id: AgentId
  /** The daemon's identifier of its provider. */
  readonly provider: string
  /** False for an agent that runs only on the connections the user adds. Absent for one with an account of its own. */
  readonly hasOwnAccount?: boolean
  /** The agent refuses to start a model it does not know with its thinking off. */
  readonly disablesOnlyKnown?: true
  /** The models that are listed before the others the agent reports, by their ids. */
  readonly newestModelIds?: readonly string[]
  /** For one without an account of its own: what the command of a connection lists besides the models the daemon knows it by. */
  readonly listedModels?: readonly ModelEntry[]
  /** Name of the connection that uses the agent's own sign-in and settings. */
  readonly label: string
  /**
   * The mode of each level it has, by the daemon's ids, the most cautious first. A new Session starts in the
   * one that asks for nothing, or in the first without one, unless the user chooses another, whatever the daemon's own
   * default is. A mode of the daemon that is not among them, such as one a later release adds, is taken for one that may
   * act without asking.
   */
  readonly modes: readonly [AgentMode, ...AgentMode[]]
  /** The mode in which it plans first, for an agent without a switch for it. It is offered as that switch (planning.ts). */
  readonly planningModeId?: string
  /** What the daemon's switches of this agent are for, where the interface has a place of its own for it. */
  readonly switchCategories: Readonly<Record<string, NonNullable<ConfigOption['category']>>>
  /** Commands OpenAtelier carries out itself, whether or not the agent reports them too. */
  readonly commands: readonly AppCommand[]
  /** Names of reported commands that are of no use here. */
  readonly hiddenCommands: readonly string[]
  /**
   * Set when the agent is not told the note of a plan the user refuses, as the daemon handles the refusal itself. The note
   * then goes to it as the next message, as it would in the agent's own terminal.
   */
  readonly dropsPlanNote?: true
  /**
   * Set when the daemon goes on with an approved plan at once, in the mode the Session is in then. The mode the user chose
   * is set before the approval. Otherwise it is set after it, since the approval changes the mode.
   */
  readonly plansKeepMode?: true
  /**
   * How it is given a goal (goals.ts): the command, and what follows it to end the goal. With `pauses` its `pause` and
   * `resume` are understood as well, no such command starts a turn, and the agent goes on by itself in the mode it was told
   * last. `pauses` tells what it answers when it paused, and when it has no goal.
   */
  readonly goals?: {
    readonly command: string
    readonly clear: readonly string[]
    readonly pauses?: { readonly paused: string; readonly none: RegExp }
  }
  /** The parts of an agent plugin it takes. With `converted` MCP servers they are given to it apart from the plugin. */
  readonly pluginParts: readonly PartSupport[]
  /** How MCP servers it is given may be reached. */
  readonly mcpTransports: AgentInputs['mcp']
  /** What going back to an earlier message restores. Absent when it cannot go back. */
  readonly rewinds?: readonly ('conversation' | 'files')[]
  /** Absent when it is not known how its accounts are signed in to. */
  readonly signIn?: SignIn
  /** Set when Sessions it made elsewhere can be taken over. */
  readonly importsSessions?: true
  /** @returns The Sessions a terminal has open now on a connection, by the agent's own id. Absent when it does not tell. */
  openSessions?(supplierId?: SupplierId): Promise<ReadonlySet<string>>
  /**
   * @returns The Sessions made elsewhere on a connection that keeps them in a place of its own, which the daemon does not
   * list, the latest first. Absent when those cannot be taken over.
   */
  keptSessions?(
    supplierId: SupplierId, query: { readonly cwd?: string | undefined; readonly limit: number },
  ): Promise<readonly KeptSession[]>
  /**
   * The model calls of a Session, those of its subagents included, from the agent's own files. Only numbers, times, ids and
   * the names of models may be taken from them. Absent when it keeps none.
   */
  callsOf?(session: SessionRecords, mark: string | undefined, signal: AbortSignal): AsyncIterable<CallBatch>
  /** Set when the daemon knows how much of the allowances of its account is used. */
  readonly reportsLimits?: true
  /** Set when it can work in further directories, through `launchArguments`. */
  readonly takesDirectories?: true
  /** Set when it can be given other models to go on with, through `launchArguments`. */
  readonly takesFallbackModels?: true
  /**
   * @returns The definitions of the user and of a directory it can start as, through `launchArguments`. Absent when it
   * cannot start as one.
   */
  personasIn?(directory: string | undefined, supplierId?: SupplierId): Promise<NonNullable<AgentEntry['personas']>>
  /** @returns Arguments added to its command at each start. */
  launchArguments?(brought: {
    readonly cwd: string
    readonly supplierId: SupplierId
    /** The model it starts on, as far as that is known. */
    readonly modelId?: string
    /** Directories to load plugins from. */
    readonly plugins: readonly string[]
    /** Further directories to work in. */
    readonly directories: readonly string[]
    /** The definition to start as. */
    readonly personaId?: string
    /** Models to go on with, in this order. */
    readonly fallbackModelIds: readonly string[]
  }): readonly string[]
  /**
   * @returns Settings its command starts with as `--settings`, a JSON object with at least one entry, over those of the
   * user's own files. Absent for an agent that takes its settings another way, undefined when there are none.
   */
  launchSettings?(supplierId: SupplierId): string | undefined
  /** @returns What a command or skill of a plugin is called after `/`, for an agent that loads plugins. */
  pluginCommandName?(plugin: string, name: string): string
  /**
   * Connections besides the agent's own account. The user changes them while the Host runs, so they are read anew each
   * time; one that did not change stays the same object.
   */
  readonly suppliers: readonly PaseoSupplier[]
  /** What the user says of the agent on this computer, for every connection of it; read anew each time. */
  readonly place?: AgentPlace | undefined
  /** How the agent's own account is offered. Everything the daemon reports, before the others, when absent. */
  readonly ownAccount?: OwnAccount | undefined
  /** @returns Stops telling that `suppliers`, `ownAccount`, `defaultSupplierId`, `listedModels` or a stored key changed. */
  followSuppliers?(changed: () => void): () => void
  /** The connection every new Session starts on, one of `suppliers`. The first that is offered when absent. */
  readonly defaultSupplierId?: SupplierId | undefined
  /**
   * Whether the directory the history gives for a command is the agent's own word. Otherwise its row names none. What a
   * request says is `commandDirectoryIn`.
   */
  readonly namesCommandDirectory: boolean
  /** Whether the agent opens the files named after an `@` only in the last block of a message, and only if that is text. */
  readonly opensMentionsInLastTextOnly: boolean
  /** @returns The call a request is about, as the history names it, or undefined when the daemon does not say. */
  callIn(request: PermissionRequest): string | undefined
  /** @returns Where the command of a request will run, only as the agent itself says it. */
  commandDirectoryIn(request: PermissionRequest): string | undefined
  /** @returns In what an approved call goes further than the agent's ordinary ones. */
  wideningIn(request: PermissionRequest): Widening
  /** @returns The account state, from the daemon's diagnostic text. Anything unexpected is unknown, not signed out. */
  loginOf(diagnostic: string): AccountLogin
  /**
   * Whether a connection nobody is signed in to may run all the same, on something the check of its account does not see, such as
   * a key in the settings of a project. True as well where that cannot be told.
   * @param directory Directory a Session would work in, absent for the user alone.
   * @param supplierId The connection, `official` for the agent's own account.
   */
  mayRunSignedOut?(directory: string | undefined, supplierId: SupplierId): Promise<boolean>
  /** @returns What a failed turn came from, by the agent's own code; `turn-failed` for one it does not know. */
  turnFailureCode(failure: TurnFailure): TurnFailureCode
  /** @returns What a tool request is about, where the daemon's detail tells it wrongly or leaves out what the input has. */
  detailIn?(request: PermissionRequest): Detail | undefined
  /** @returns What the user cannot be shown of a tool request, besides what is missing in the daemon's detail. */
  unshownIn(request: PermissionRequest): readonly Unshown[]
  /**
   * @returns The command that would run, from the request's own input, or undefined when it names none. It is what the user
   * is shown. When the daemon's detail has another, the request can only be refused.
   */
  commandIn(request: PermissionRequest): RequestedCommand | undefined
  /** @returns Where a search looks, from the request's own input: the daemon's detail keeps only the text looked for. */
  searchScopeIn(request: PermissionRequest): SearchScope | undefined
  /** @returns The questions of a request, or undefined when any of them cannot be shown faithfully. */
  questionsIn(request: PermissionRequest): Question[] | undefined
  /** @returns Lasting approvals offered by the agent. Warnings exclude all but `holdsForAnyInput`. */
  lastingIn(request: PermissionRequest): readonly LastingApproval[]
  /**
   * @returns The modes a Session can go on in once a request that is not a plan is approved, the most cautious first. A plan
   * can be carried out in any of `modes`.
   */
  modesAfter(request: PermissionRequest): readonly string[]
  /** @returns The changed tool input through which the agent reads the answers. */
  answerInput(answers: readonly QuestionAnswer[]): Record<string, unknown>
  /** @returns Settings files the agent leaves out without saying so, for a directory or for the user alone. */
  settingsProblems?(directory: string | undefined): Promise<NonNullable<AgentEntry['settingsProblems']>>
}

/** @param agent One agent in the daemon.
 * @returns Its registration key. Each agent registers on its own, so one can be turned off without the others.
 */
export function providerKey(agent: PaseoAgent): ProviderKey {
  return brandString<ProviderKey>(`paseo:${agent.provider}`)
}
