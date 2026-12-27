/**
 * What the composer needs of the agent directory: the agents to choose from, the agent Sessions there are, and the
 * agent chosen for a conversation not started yet.
 * @module @openatelier/chat-agent-sessions/client/service
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  AccountLimit, AgentEntry, AgentId, CommandAction, LaunchProfile, ProfileBook, ProfileFields, ProfileRef, ProfileRequest,
  ConfigChange, ConfigOption, Destination, ForgeBlock, ForgeSearch, ImportableSession, PersonaEntry, SessionEntry,
  SessionState, SupplierId, WhenBusy,
} from '@openatelier/agent-contracts/public'
import type { ModeWords } from './modes/words.ts'
import type { SwitchWords } from './switches/words.ts'

/** Settings opened from a model picker. */
export type ProfileEditor = ({ kind: 'edit'; id: string } | { kind: 'create'; fields: ProfileFields }) & { cwd?: string }

/** Discovery status, shared by the picker and both settings views. */
export type ProfileIssue = { kind: 'missing' | 'invalid' } | { kind: 'loading' | 'failed'; reason: string }

/** A profile with display labels and a checked selection. */
export interface ProfileRow {
  readonly profile: LaunchProfile
  readonly issue?: ProfileIssue
  readonly choice: AgentChoice | undefined
  readonly description: string
  readonly unattended: boolean
}

/** Access to the local Host's profile library. */
export interface ProfilePanel {
  readonly agents: HostObservable<readonly AgentEntry[]>
  controls(agentId: AgentId, supplierId: SupplierId, modelId: string, cwd?: string): Promise<readonly ConfigOption[]>
  switchWords(option: ConfigOption): SwitchWords | undefined
  access(request: ProfileRequest, cwd?: string): Promise<ProfileBook>
  providerName(agent: AgentEntry, supplier: AgentEntry['suppliers'][number]): string
  issue(book: ProfileBook, provider: string, agents: readonly AgentEntry[]): ProfileIssue | undefined
  rows(book: ProfileBook, agents: readonly AgentEntry[]): readonly ProfileRow[]
  open(editor?: ProfileEditor): void
  take(): ProfileEditor | undefined
  modeWords(mode: AgentEntry['modes'][number]): ModeWords
}

/** What a new conversation is started with. */
export interface AgentChoice {
  readonly profile?: ProfileRef
  readonly agentId: AgentId
  readonly supplierId?: SupplierId
  readonly modelId?: string
  readonly strengthId?: string
  readonly modeId?: string
  /** One of {@link DraftOffer.personas}; it stays for the whole conversation. */
  readonly personaId?: string
  /** Other models of the same connection, in the order they are tried. */
  readonly fallbackModelIds?: readonly string[]
  /** Values of {@link DraftOffer.options} that are not the default. */
  readonly config?: readonly ConfigChange[]
}

/** Who is to go on with a conversation. The composer adds the mode where none is said. */
export type MoveTarget = Omit<Destination, 'modeId'> & Partial<Pick<Destination, 'modeId'>>

/**
 * What becomes of a conversation with its next message: another agent goes on with it, or another connection that keeps its
 * conversations elsewhere.
 */
export interface PlannedMove {
  readonly to: MoveTarget
  /**
   * `chosen`: the next message takes it there. `leaving`: one is on its way.
   * `failed`: it did not move, and is where it was.
   */
  readonly phase: 'chosen' | 'leaving' | 'failed'
  /** Why it failed, in the user's words. */
  readonly reason?: string
}

/** What a blank conversation can be started with beyond connection, model and mode. A part is absent while it is not known. */
export interface DraftOffer {
  readonly personas?: readonly PersonaEntry[]
  readonly options?: readonly ConfigOption[]
}

/** What each Enter does with a message while a turn runs. */
export interface EnterKeys {
  readonly modEnter?: boolean
  readonly plain: WhenBusy
  /** With Cmd or Ctrl. */
  readonly accelerated: WhenBusy
}

/** Shows, in place of a draft, the Session made for it. */
export type ShowStarted = (draft: SessionId, session: SessionId) => Promise<void>

/** Brings a conversation of the directory to the user. */
export type ShowSession = (session: SessionId) => Promise<void>

/** Opens a blank conversation beside another one; undefined when there is no room for it. */
export type OpenBlank = (near: SessionId, path?: string, inTab?: boolean) => Promise<SessionId | undefined>

/** Carries out an action of the interface for a conversation; `input` is what followed the command. */
export type RunAction = (session: SessionId, input: string) => Promise<void> | void

/** A plan an agent waits to have approved. */
export interface WaitingPlan {
  readonly title: string
  readonly markdown: string
}

/** `ctx.agentSessions`. */
export interface AgentSessionsService {
  readonly profiles: ProfilePanel
  /** Search and attach repository resources using the active Session's directory and upload receipts. */
  readonly forge: {
    search(session: SessionId, text: string, signal: AbortSignal): Promise<ForgeSearch>
    attach(session: SessionId, block: ForgeBlock): boolean
    lookup(receiptId: string): ForgeBlock | undefined
  }
  /** Every agent that is there, in the Host's order; one that is `unlisted` is not to be offered. Empty while {@link known} is. */
  readonly agents: HostObservable<readonly AgentEntry[]>
  /**
   * The same with the ones the user removed, to name and draw the agents of earlier conversations. Empty until the directory
   * answered, and without a directory.
   */
  readonly known: HostObservable<readonly AgentEntry[]>
  /**
   * Say why an agent cannot start a conversation now.
   * @param agent - one of {@link agents}.
   * @returns the reason in the interface's language, or undefined when it can.
   */
  problemOf(agent: AgentEntry): string | undefined
  /**
   * Say what a mode of an agent is called and what the agent does in it, the same for every agent of one level.
   * @param mode - one of the agent's modes.
   * @returns the words, in the interface's language.
   */
  modeWords(mode: AgentEntry['modes'][number]): ModeWords
  /**
   * Say what one of an agent's own switches is called and what it does, the same for every agent that has it.
   * @param option - the switch as the agent describes it.
   * @returns the words, in the interface's language; undefined for one nothing is known of, which keeps the agent's own.
   */
  switchWords(option: Pick<ConfigOption, 'id' | 'category'>): SwitchWords | undefined
  /** The Sessions of agents DSH does not open itself, by the id they have in `ctx.sessions`. */
  readonly sessions: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
  /**
   * The plans that wait for the user in open conversations, by the address their approval card opens them under. One that
   * was answered is not here any more, and neither is one of a conversation no tab shows.
   */
  readonly planReviews: HostObservable<ReadonlyMap<string, WaitingPlan>>
  /** What holds now for those of {@link sessions} that are open. */
  readonly states: HostObservable<ReadonlyMap<SessionId, SessionState>>
  /**
   * Have an open conversation go on with another model, strength or mode of its agent.
   * @param session - one of {@link states}.
   * @param choice - what it is to run with.
   * @returns once the agent took it; rejects with the reason in the user's words.
   */
  configure(session: SessionId, choice: AgentChoice): Promise<void>
  /** What the user has Enter do while a turn runs. */
  readonly busyEnter: HostObservable<WhenBusy>
  /** Sending requires Ctrl or Cmd. */
  readonly modEnter: HostObservable<boolean>
  /**
   * Tell what each Enter does while a turn runs, as {@link busyEnter} has it now.
   * @param isAwaiting - whether the turn waits for the user.
   * @returns what plain Enter and the accelerated one do.
   */
  enterKeys(isAwaiting: boolean): EnterKeys
  /** Where the next message of each conversation takes it; one that stays is not in it. */
  readonly moves: HostObservable<ReadonlyMap<SessionId, PlannedMove>>
  /**
   * Have the next message of a conversation take it somewhere. Nothing moves before one is sent.
   * @param session - one of {@link sessions}.
   * @param to - who goes on with it; undefined to leave it where it is. A message that waits to take it away is not touched.
   */
  planMove(session: SessionId, to: MoveTarget | undefined): void
  /**
   * Ask what is left of the allowances of the account a conversation runs on.
   * @param session - one of {@link sessions}.
   * @returns the allowances, none while no conversation runs on the account, and undefined when its agent cannot tell or it
   * runs on no account; rejects with the reason in the user's words.
   */
  limits(session: SessionId): Promise<readonly AccountLimit[] | undefined>
  /**
   * Read what a conversation runs with, or what a blank one is to start with, to go on the same way.
   * @param session - one of {@link sessions}, or a blank conversation an agent was chosen for.
   * @returns its agent and settings, undefined for any other conversation.
   */
  settingsOf(session: SessionId): AgentChoice | undefined
  /**
   * Read what a new conversation with the agent of another one starts with.
   * @param session - what {@link settingsOf} takes.
   * @returns the settings of that one, but on the agent's own choice of connection and its defaults where the Host sets
   * one, and without a connection while that is not known; undefined for any other conversation.
   */
  startingSettingsOf(session: SessionId): AgentChoice | undefined
  /**
   * Give one setting of an open conversation another value.
   * @param session - one of {@link states}.
   * @param change - the setting and a value of its type.
   * @returns once the agent took it; rejects with the reason in the user's words.
   */
  change(session: SessionId, change: ConfigChange): Promise<void>
  /**
   * Forget what was chosen for the blank conversations no tab holds any more, so it neither piles up nor comes back with
   * a blank conversation used again.
   * @param kept - the conversations of every recorded tab.
   */
  keepDrafts(kept: ReadonlySet<SessionId>): void
  /** What the blank conversations asked about with {@link look} can be started with. */
  readonly offers: HostObservable<ReadonlyMap<SessionId, DraftOffer>>
  /**
   * Find out what a blank conversation can be started with, again once its directory, connection or model is another.
   * @param draft - the blank conversation.
   */
  look(draft: SessionId): void
  /**
   * The same, and once more for what could not be read. Only for something the user does, never for every change.
   * @param draft - the blank conversation.
   */
  lookAgain(draft: SessionId): void
  /** The agent chosen for a blank conversation; one without an entry belongs to DSH. */
  readonly choices: HostObservable<ReadonlyMap<SessionId, AgentChoice>>
  /**
   * Choose the agent that starts a blank conversation. Its Session is made when the first message is sent.
   * @param draft - blank conversation being written in.
   * @param choice - the agent and its settings, or undefined to leave the conversation to DSH.
   */
  choose(draft: SessionId, choice: AgentChoice | undefined): void
  /**
   * Have a blank conversation in another directory start exactly as this one was to: with the same agent and settings,
   * the connection included, going on from the same earlier conversation. One left to DSH stays with it.
   * @param from - the blank conversation chosen for.
   * @param to - the blank conversation that takes its place.
   * @returns once the other directory was asked: what of the choice it is known not to offer. The agent itself refuses,
   * when it starts, what could not be asked about.
   */
  copyDraft(from: SessionId, to: SessionId): Promise<Pick<AgentChoice, 'personaId' | 'config'>>
  /**
   * Say how the interface shows the Session a draft became.
   * @param show - has every tab on the draft show the Session; resolves once they do.
   * @returns the disposer.
   */
  showStarted(show: ShowStarted): () => void
  /**
   * Say how the interface brings a conversation to the user, such as a subagent's or the one another goes on from.
   * @param show - its Session is in {@link sessions} already.
   * @returns the disposer.
   */
  showSessions(show: ShowSession): () => void
  /**
   * Say which conversations the user has open: putting one away puts away what is under it, except what is open, which goes
   * on by itself.
   * @param isOpen - whether one is.
   * @returns the disposer.
   */
  knowOpen(isOpen: (session: SessionId) => boolean): () => void
  /**
   * Say how the interface opens a blank conversation, for one that goes on from another.
   * @param open - makes it and shows it.
   * @returns the disposer.
   */
  openBlanks(open: OpenBlank): () => void
  /**
   * List the conversations the agents have from outside OpenAtelier, the latest first.
   * @returns them; rejects with the reason in the user's words.
   */
  importable(): Promise<readonly ImportableSession[]>
  /**
   * Take one of them over.
   * @param found - one of {@link importable}.
   * @returns its Session; rejects with the reason in the user's words.
   */
  takeOver(found: ImportableSession): Promise<SessionId>
  /**
   * Put one of these Sessions away with what is under it, or bring it back with what was put away along with it.
   * @param session - one of {@link sessions}.
   * @param archived - whether it is to be put away.
   * @returns once the Host stored it; rejects with the reason in the user's words.
   */
  setArchived(session: SessionId, archived: boolean): Promise<void>
  /**
   * Stop only a command the provider still reports as running and individually stoppable.
   * @param session - one of {@link sessions}.
   * @param taskId - the command's task.
   * @returns whether it was asked to stop; false when it no longer can be.
   */
  stopCommand(session: SessionId, taskId: string): Promise<boolean>
  /**
   * Check or repeat one recorded test command.
   * @param session - one of {@link sessions}.
   * @param callId - the call that ran the tests.
   * @param execute - whether to run it again; otherwise it is only checked whether it can be.
   * @param signal - the caller's lifetime.
   * @returns the output of a run, or empty text for a check that passed; null when it cannot be repeated.
   */
  replayTests(session: SessionId, callId: string, execute: boolean, signal: AbortSignal): Promise<string | null>
  /**
   * Read a picture, a test report or one line of a file of a Session's project.
   * @param session - one of {@link sessions}.
   * @param path - the file, absolute or within the project.
   * @param part - `image`, `report`, or the number of the line, from 1.
   * @param signal - the caller's lifetime.
   * @returns a data URL for a picture, or else text; undefined when it cannot be read.
   */
  projectContent(session: SessionId, path: string, part: 'image' | 'report' | number, signal: AbortSignal): Promise<string | undefined>
  /**
   * Release a Session from its parent, keeping all messages.
   * @param session - one of {@link sessions}.
   * @returns once the Host stored it; rejects with the reason in the user's words.
   */
  detach(session: SessionId): Promise<void>
  /**
   * Carry out what a command after `/` stands for. A command whose action nobody carries out is not offered.
   * @param action - the action.
   * @param run - does it; a rejection is shown to the user as it is worded.
   * @returns the disposer.
   */
  onCommand(action: CommandAction, run: RunAction): () => void
  /**
   * Look for the agents again, as after installing one.
   * @returns once the Host looked; the found agents arrive through `agents`.
   */
  refresh(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The agent directory as the conversation interface sees it, provided by `@openatelier/chat-agent-sessions`. */
    agentSessions: AgentSessionsService
  }
}

export { storedMap, storeMap } from './stored.ts'
export { DetachConfirmation } from './DetachConfirmation.tsx'
export { detachWords } from './detach-words.ts'
