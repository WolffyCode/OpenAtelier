/**
 * Where the next message of a conversation takes it. Nothing moves before a message does: until then the choice is only kept
 * here, in this window, and goes with the conversation when no tab shows it any more.
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Destination, MessageId, SessionEntry, SessionState } from '@openatelier/agent-contracts/public'
import type { MoveTarget, PlannedMove } from '../service.ts'

/** The list tells that a conversation moved right after its message did; it is not waited for any longer than this. */
const ARRIVAL_MS = 5_000

/** What is known of the conversations. */
export interface MoveFacts {
  entryOf(session: SessionId): SessionEntry | undefined
  /** What holds now for each open conversation. */
  states(): ReadonlyMap<SessionId, SessionState>
  /** Whether it is certain that nobody is signed in there. */
  isSignedOut(session: SessionId, to: MoveTarget): boolean
}

/** A choice made here. The waiting ones are the Host's. */
type Planned = Omit<PlannedMove, 'phase' | 'waiting'> & { readonly phase: 'chosen' | 'leaving' | 'failed' }

function isThere(entry: SessionEntry, { agentId, supplierId }: MoveTarget): boolean {
  return entry.agentId === agentId && entry.supplierId === supplierId
}

/** Keeps the choice of each conversation until it moved or the user thinks better of it. */
export class PlannedMoves {
  readonly current = createSnapshotStore<ReadonlyMap<SessionId, PlannedMove>>(new Map())
  private readonly planned = new Map<SessionId, Planned>()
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
   * @returns where it takes the conversation, `failed` when it cannot, which is told, and undefined when it stays.
   */
  leave(session: SessionId): Destination | 'failed' | undefined {
    const move = this.planned.get(session)
    if (move?.phase !== 'chosen' || move.to.modeId === undefined) return undefined
    const to: Destination = { ...move.to, modeId: move.to.modeId }
    if (this.facts.isSignedOut(session, to)) {
      this.fail(session, to)
      return 'failed'
    }
    this.set(session, { to, phase: 'leaving' })
    return to
  }

  /** The message was taken: the conversation is on its way there, or the message waits for the turn to end. */
  arrive(session: SessionId): void {
    clearTimeout(this.arrivals.get(session))
    this.arrivals.set(session, setTimeout(() => {
      this.arrivals.delete(session)
      if (this.planned.get(session)?.phase === 'leaving') this.set(session, undefined)
    }, ARRIVAL_MS))
    this.refresh()
  }

  /**
   * It did not move.
   * @param session - the conversation.
   * @param to - where it was to go.
   * @param reason - why not, in the user's words.
   */
  fail(session: SessionId, to: MoveTarget, reason?: string): void {
    const isSignedOut = this.facts.isSignedOut(session, to)
    this.set(session, { to, phase: 'failed', ...isSignedOut ? { isSignedOut } : {}, ...reason === undefined ? {} : { reason } })
  }

  /** The message that is to take a conversation somewhere once its turn is over. */
  waitingIn(session: SessionId): { readonly messageId: MessageId; readonly to: Destination; readonly isSending: boolean } | undefined {
    for (const { messageId, to, isSending = false } of this.facts.states().get(session)?.queue ?? []) {
      if (to !== undefined) return { messageId, to, isSending }
    }
    return undefined
  }

  /** Take in whatever became known of the conversations. */
  refresh(): void {
    for (const [session, move] of this.planned) {
      const entry = this.facts.entryOf(session)
      const hasLeft = move.phase === 'leaving' && this.waitingIn(session) !== undefined
      if (entry === undefined || isThere(entry, move.to) || hasLeft) this.planned.delete(session)
      // Signed in since: the user sends it when they want to.
      else if (move.isSignedOut === true && !this.facts.isSignedOut(session, move.to)) this.planned.set(session, { to: move.to, phase: 'chosen' })
    }
    const next = new Map<SessionId, PlannedMove>(this.planned)
    for (const [session, { queueProblem, queueHeld }] of this.facts.states()) {
      const waiting = this.waitingIn(session)
      if (waiting === undefined || next.has(session)) continue
      const { to, messageId, isSending } = waiting
      // One held back since the turn was stopped goes when the user sends it.
      let phase: PlannedMove['phase'] = queueHeld === true ? 'chosen' : 'waiting'
      if (isSending) phase = 'leaving'
      if (queueProblem !== undefined) phase = 'failed'
      const isSignedOut = queueProblem !== undefined && this.facts.isSignedOut(session, to)
      next.set(session, { to, waiting: messageId, phase, ...isSignedOut ? { isSignedOut } : {} })
    }
    if (JSON.stringify([...next]) !== JSON.stringify([...this.current.getSnapshot()])) this.current.set(next)
  }

  private set(session: SessionId, move: Planned | undefined): void {
    if (move === undefined) this.planned.delete(session)
    else this.planned.set(session, move)
    this.refresh()
  }

  dispose(): void {
    for (const timer of this.arrivals.values()) clearTimeout(timer)
  }
}
