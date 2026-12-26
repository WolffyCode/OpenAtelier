/**
 * Where the next message of a conversation takes it. Nothing moves before a message does: until then the choice is only kept
 * here, in this window, and goes with the conversation when no tab shows it any more.
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Destination, SessionEntry } from '@openatelier/agent-contracts/public'
import type { MoveTarget, PlannedMove } from '../service.ts'

/** The list tells that a conversation moved right after its message did; it is not waited for any longer than this. */
const ARRIVAL_MS = 5_000

/** What is known of the conversations. */
export interface MoveFacts {
  entryOf(session: SessionId): SessionEntry | undefined
}

function isThere(entry: SessionEntry, { agentId, supplierId }: MoveTarget): boolean {
  return entry.agentId === agentId && entry.supplierId === supplierId
}

/** Keeps the choice of each conversation until it moved or the user thinks better of it. */
export class PlannedMoves {
  readonly current = createSnapshotStore<ReadonlyMap<SessionId, PlannedMove>>(new Map())
  private readonly arrivals = new Map<SessionId, ReturnType<typeof setTimeout>>()

  /** @param facts - what is known of the conversations. */
  constructor(private readonly facts: MoveFacts) {}

  /**
   * Have the next message of a conversation take it somewhere, or leave it where it is.
   * @param session - the conversation.
   * @param to - who goes on with it.
   */
  plan(session: SessionId, to: MoveTarget | undefined): void {
    this.set(session, to && { to, phase: 'chosen' })
  }

  /**
   * A message is about to leave.
   * @param session - its conversation.
   * @returns where it takes the conversation, and undefined when it stays.
   */
  leave(session: SessionId): Destination | undefined {
    const move = this.current.getSnapshot().get(session)
    if (move?.phase !== 'chosen' || move.to.modeId === undefined) return undefined
    const to: Destination = { ...move.to, modeId: move.to.modeId }
    this.set(session, { to, phase: 'leaving' })
    return to
  }

  /**
   * The message was taken, and the conversation is on its way there.
   * @param session - the conversation.
   */
  arrive(session: SessionId): void {
    clearTimeout(this.arrivals.get(session))
    this.arrivals.set(session, setTimeout(() => {
      this.arrivals.delete(session)
      this.settle(session, undefined)
    }, ARRIVAL_MS))
  }

  /**
   * The message waits for the turn to end and has the choice with it. One the user made since is for the next message.
   * @param session - the conversation.
   */
  waits(session: SessionId): void {
    this.settle(session, undefined)
  }

  /**
   * The message did not leave, so the next one is to take the conversation there.
   * @param session - the conversation.
   * @param to - where it was to go.
   */
  stay(session: SessionId, to: Destination): void {
    this.settle(session, { to, phase: 'chosen' })
  }

  /**
   * It did not move.
   * @param session - the conversation.
   * @param to - where it was to go.
   * @param reason - why not, in the user's words.
   */
  fail(session: SessionId, to: Destination, reason?: string): void {
    this.settle(session, { to, phase: 'failed', ...reason === undefined ? {} : { reason } })
  }

  /** Take in whatever became known of the conversations. */
  refresh(): void {
    for (const [session, { to }] of this.current.getSnapshot()) {
      const entry = this.facts.entryOf(session)
      if (entry === undefined || isThere(entry, to)) this.set(session, undefined)
    }
  }

  /** What became of a message says nothing about a choice made after it left. */
  private settle(session: SessionId, move: PlannedMove | undefined): void {
    if (this.current.getSnapshot().get(session)?.phase === 'leaving') this.set(session, move)
  }

  private set(session: SessionId, move: PlannedMove | undefined): void {
    const next = new Map(this.current.getSnapshot())
    if (move === undefined) next.delete(session)
    else next.set(session, move)
    this.current.set(next)
  }

  dispose(): void {
    for (const timer of this.arrivals.values()) clearTimeout(timer)
  }
}
