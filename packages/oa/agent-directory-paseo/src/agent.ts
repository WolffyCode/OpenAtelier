/** What the daemon does not know about one command-line agent. Everything else here works for all of them alike. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CallBatch, ProviderKey } from '@openatelier/agent-contracts/host'
import type { PartSupport } from '@openatelier/agent-contracts/extensions'
import type {
  AgentEntry, AgentId, AgentInputs, Asked, Command, ConfigOption, Detail, ImportableSession,
  KeyRisk, ModeEntry, ModelEntry, Pending, Question,
  SupplierId, TerminalProblem, TurnFailureCode, Unshown,
} from '@openatelier/agent-contracts/public'
import type { AgentSnapshot, TimelineEntry } from './client.ts'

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

/** A tool call as the daemon's history keeps it. */
export type RecordedCall = Pick<Extract<TimelineEntry['item'], { type: 'tool_call' }>, 'name' | 'mcp' | 'detail' | 'metadata'>

/** A question and the user's answer to it: the labels chosen, then any text of the user's own. */
export interface QuestionAnswer { readonly question: Question; readonly values: readonly string[] }

/** A command OpenAtelier carries out itself. */
export type AppCommand = Extract<Command, { runner: 'app' }>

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

/** How to resume a terminal Session, or why none of the configured connections can safely take it. */
export type TerminalChoice = { readonly supplierId: SupplierId; readonly modelId?: string } | { readonly terminalProblem: TerminalProblem }

/** Where an agent keeps what it recorded of a Session. */
export interface SessionRecords {
  /** The agent's own ids of it: the one it goes on under, and those it left behind when it went back. */
  readonly keys: readonly string[]
  /** The variables that say where the files are, empty for the agent's own directory. */
  readonly places: Readonly<Record<string, string>>
  readonly updatedAt: number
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
  /**
   * The command it starts in place of the agent's, with arguments that go first. It has a sign-in of its own. Once a Session was
   * made on it the daemon also starts it to look up its version, with these arguments.
   */
  readonly command?: readonly [string, ...string[]]
  /**
   * Variables, none of them secret, that say where the agent keeps the Sessions of this connection, when that is not its
   * usual place. A Session can only move between connections that keep them in the same place.
   */
  readonly places?: Readonly<Record<string, string>>
  /**
   * @returns Why the key must not be handed over for a Session in a directory: settings there that would pass it on, or another
   * reason in words for the user. Undefined when nothing speaks against it.
   */
  refusalIn?(directory: string): Promise<{ readonly reason: string } | { readonly keyRisk: KeyRisk } | undefined>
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
}

/** One agent that runs in the private daemon. */
export interface PaseoAgent {
  /** The id the Host's configuration lists it under. */
  readonly id: AgentId
  /** The daemon's identifier of its provider. */
  readonly provider: string
  /** The agent refuses to start a model it does not know with its thinking off. */
  readonly disablesOnlyKnown?: true
  /** The models that are listed before the others the agent reports, by their ids. */
  readonly newestModelIds?: readonly string[]
  /** Name of the connection that uses the agent's own sign-in and settings. */
  readonly label: string
  /** Permission descriptions and their relative levels. The provider snapshot determines order and default. */
  readonly modes: readonly [AgentMode, ...AgentMode[]]
  /** The mode in which it plans first, for an agent without a switch for it. It is offered as that switch (planning.ts). */
  readonly planningModeId?: string
  /** What the daemon's switches of this agent are for, where the interface has a place of its own for it. */
  readonly switchCategories: Readonly<Record<string, NonNullable<ConfigOption['category']>>>
  /** Commands OpenAtelier carries out itself, whether or not the agent reports them too. */
  readonly commands: readonly AppCommand[]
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
  /** Set when Sessions it made elsewhere can be taken over. */
  readonly importsSessions?: true
  /** In a shared store, identify the connection and model from the terminal's own records. Report ambiguity before opening the Session. */
  terminalConnections?(
    keys: ReadonlySet<string>, choices: ReadonlyMap<SupplierId, readonly string[]>,
  ): Promise<ReadonlyMap<string, TerminalChoice>>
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
  /** @returns Stops telling that `suppliers`, `ownAccount`, `defaultSupplierId` or a stored key changed. */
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
  /** @returns What a call of the history asked the user and what was answered, or undefined for a call that asks nothing. */
  askedIn(call: RecordedCall): Asked['questions'] | undefined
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
