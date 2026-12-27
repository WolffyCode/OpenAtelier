/** What goes with the next message, where it takes the conversation, and what Enter does. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Destination, ForgeBlock, ForgeSearch, WhenBusy } from '@openatelier/agent-contracts/public'
import type { WindowParts } from '../window-parts.ts'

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

/** What each Enter does with a message while a turn runs. */
export interface EnterKeys {
  readonly modEnter?: boolean
  readonly plain: WhenBusy
  /** With Cmd or Ctrl. */
  readonly accelerated: WhenBusy
}

/** This part of `ctx.agentSessions`. */
export interface SendingService {
  /** Search and attach repository resources using the active Session's directory and upload receipts. */
  readonly forge: {
    search(session: SessionId, text: string, signal: AbortSignal): Promise<ForgeSearch>
    attach(session: SessionId, block: ForgeBlock): boolean
    lookup(receiptId: string): ForgeBlock | undefined
  }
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
}

/**
 * Make this part of the service.
 * @param parts - what it is made from.
 * @returns the part.
 */
export function sendingService(parts: WindowParts): SendingService {
  const { sessions, busyEnter } = parts
  return {
    forge: sessions.uploads.forge,
    busyEnter: busyEnter.current, modEnter: busyEnter.modEnter, enterKeys: isAwaiting => busyEnter.keys(isAwaiting),
    moves: sessions.moves.current, planMove: (session, to) => { sessions.moves.plan(session, to) },
  }
}
