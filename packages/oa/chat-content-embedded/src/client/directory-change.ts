/**
 * One tab changing its directory, which gives it another conversation. What the user sends before the change is through
 * must not go to the conversation being left, where it would run in the wrong directory and out of sight: it waits as
 * the draft and leaves once, from the conversation the tab ends up on.
 * @module
 */
import type { SendingHold, SessionInput, WaitingSubmission } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** What a change needs of the conversations. */
export interface DraftPlaces {
  /** @returns the Session's composer; undefined once the Session is let go. */
  inputOf(session: SessionId): Pick<SessionInput, 'holdSending' | 'submit' | 'state' | 'notify'> | undefined
  /** @returns once the files of the Session's draft are uploaded: whether every one of them can go with a message. */
  filesReady(session: SessionId): Promise<boolean>
}

/** Moves the draft into a Session; `isSendable` tells whether that Session is all the user set, so a message may leave by itself. */
type MoveDraft = (to: SessionId, move: () => void, isSendable: boolean) => void

/** The directory changes of one tab, from the first pick to the end of the last one made meanwhile. */
export class DirectoryChange {
  private picks = 0
  /** Counts the picks, so the last one made can be told from the last one through. */
  private made = 0
  /** Where the tab went last, and by which pick. */
  private landed: { readonly pick: number; readonly session: SessionId; readonly isSendable: boolean } | undefined
  private hold: SendingHold | undefined

  constructor(private readonly places: DraftPlaces) {}

  /**
   * Run one pick of a directory.
   * @param shown - the Session the tab shows.
   * @param pick - makes the change; it moves the draft by what it is given.
   * @returns when the pick is through. The message leaves only when the last pick made is the one that moved the tab: had
   * that one failed, the user would not find it where they last meant it to go. Else it stays, unsent, in the draft.
   */
  async run(shown: SessionId, pick: (moveDraft: MoveDraft) => Promise<void>): Promise<void> {
    this.picks += 1
    this.made += 1
    const own = this.made
    this.hold ??= this.places.inputOf(shown)?.holdSending()
    try {
      await pick((to, move, isSendable) => {
        const waiting = this.hold?.end()
        move()
        this.hold = this.places.inputOf(to)?.holdSending(waiting)
        this.landed = { pick: own, session: to, isSendable }
      })
    } finally {
      this.picks -= 1
      if (this.picks === 0) {
        const waiting = this.hold?.end()
        this.hold = undefined
        const { landed } = this
        this.landed = undefined
        if (landed?.pick === this.made && landed.isSendable && waiting !== undefined) await this.send(landed.session, waiting)
      }
    }
  }

  /** Files are uploaded anew for the Session they moved to; the message goes with them or not at all. */
  private async send(session: SessionId, waiting: WaitingSubmission): Promise<void> {
    const input = this.places.inputOf(session)
    const hold = input?.holdSending(waiting)
    const isReady = await this.places.filesReady(session)
    const still = hold?.end()
    if (isReady && still !== undefined) input?.submit(still.mode, still.source)
  }
}
