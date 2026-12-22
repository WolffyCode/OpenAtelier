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
  inputOf(session: SessionId): Pick<SessionInput, 'holdSending' | 'submit'> | undefined
  /** @returns once the files of the Session's draft are uploaded: whether every one of them can go with a message. */
  filesReady(session: SessionId): Promise<boolean>
}

/** Moves the draft into a Session. */
type MoveDraft = (to: SessionId, move: () => void) => void

/** The directory changes of one tab, from the first pick to the end of the last one made meanwhile. */
export class DirectoryChange {
  private picks = 0
  private hold: SendingHold | undefined

  constructor(private readonly places: DraftPlaces) {}

  /**
   * Run one pick of a directory.
   * @param shown - the Session the tab shows.
   * @param pick - makes the change; it moves the draft by what it is given.
   * @returns when the pick is through. A pick that moved no draft leaves the message unsent, in the draft.
   */
  async run(shown: SessionId, pick: (moveDraft: MoveDraft) => Promise<void>): Promise<void> {
    this.picks += 1
    this.hold ??= this.places.inputOf(shown)?.holdSending()
    let landed: SessionId | undefined
    try {
      await pick((to, move) => {
        const waiting = this.hold?.end()
        move()
        this.hold = this.places.inputOf(to)?.holdSending(waiting)
        landed = to
      })
    } finally {
      this.picks -= 1
      if (this.picks === 0) {
        const waiting = this.hold?.end()
        this.hold = undefined
        if (landed !== undefined && waiting !== undefined) await this.send(landed, waiting)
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
