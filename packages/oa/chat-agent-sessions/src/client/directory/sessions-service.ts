/** The Sessions there are, and moving them about in the list. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEntry } from '@openatelier/agent-contracts/public'
import type { WindowParts } from '../window-parts.ts'

/** Brings a conversation of the directory to the user. */
export type ShowSession = (session: SessionId) => Promise<void>

/** This part of `ctx.agentSessions`. */
export interface SessionsService {
  /** The Sessions of agents DSH does not open itself, by the id they have in `ctx.sessions`. */
  readonly sessions: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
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
   * Put one of these Sessions away with what is under it, or bring it back with what was put away along with it.
   * @param session - one of {@link sessions}.
   * @param archived - whether it is to be put away.
   * @returns once the Host stored it; rejects with the reason in the user's words.
   */
  setArchived(session: SessionId, archived: boolean): Promise<void>
  /**
   * Release a Session from its parent, keeping all messages.
   * @param session - one of {@link sessions}.
   * @returns once the Host stored it; rejects with the reason in the user's words.
   */
  detach(session: SessionId): Promise<void>
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function sessionsService(parts: WindowParts): SessionsService {
  const { sessions, showWith } = parts
  const { list } = sessions
  return {
    sessions: sessions.entries,
    showSessions: showWith,
    knowOpen: (isOpen) => {
      list.isOpen = isOpen
      return () => { if (list.isOpen === isOpen) list.isOpen = undefined }
    },
    detach: session => list.detach(session),
    setArchived: (session, archived) => list.setArchived(session, archived),
  }
}
