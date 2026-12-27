/** Conversations not started yet. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentId, ConfigChange, ConfigOption, PersonaEntry, ProfileRef, SupplierId } from '@openatelier/agent-contracts/public'
import type { WindowParts } from '../window-parts.ts'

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

/** What a blank conversation can be started with beyond connection, model and mode. A part is absent while it is not known. */
export interface DraftOffer {
  readonly personas?: readonly PersonaEntry[]
  readonly options?: readonly ConfigOption[]
}

/** Shows, in place of a draft, the Session made for it. */
export type ShowStarted = (draft: SessionId, session: SessionId) => Promise<void>

/** Opens a blank conversation beside another one; undefined when there is no room for it. */
export type OpenBlank = (near: SessionId, path?: string, inTab?: boolean) => Promise<SessionId | undefined>

/** This part of `ctx.agentSessions`. */
export interface DraftsService {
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
   * Say how the interface opens a blank conversation, for one that goes on from another.
   * @param open - makes it and shows it.
   * @returns the disposer.
   */
  openBlanks(open: OpenBlank): () => void
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function draftsService(parts: WindowParts): DraftsService {
  const { drafts, continuations } = parts
  return {
    choices: drafts.choices,
    offers: drafts.offers.current, look: (draft) => { drafts.offers.look(draft) },
    lookAgain: (draft) => { drafts.offers.lookAgain(draft) },
    keepDrafts: (kept) => { drafts.keep(kept) },
    choose: (draft, choice) => { drafts.choose(draft, choice) },
    copyDraft: (from, to) => drafts.copy(from, to),
    showStarted: show => drafts.showStarted(show),
    openBlanks: (open) => {
      continuations.openBlank = open
      return () => { if (continuations.openBlank === open) continuations.openBlank = undefined }
    },
  }
}
