/** Where a conversation took another turn from this window: it went back, or goes on with another model. No agent keeps this. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@openatelier/agent-contracts/public'
import { storedMap, storeMap } from '../stored.ts'

const STORAGE_KEY = 'oa.agent-marks'

/** One change, after the last message of the user it follows. */
export type Mark =
  | { readonly kind: 'model'; readonly after: MessageId; readonly model: string }
  | { readonly kind: 'rewind'; readonly after: MessageId; readonly turns: number; readonly withFiles: boolean }

/** The changes of every conversation, kept across a reload. */
export class ConversationMarks {
  private readonly marks = storedMap<SessionId, readonly Mark[]>(STORAGE_KEY)

  /**
   * Read what follows a message.
   * @param session - the conversation.
   * @param after - a message of the user.
   * @returns the changes made after its turn, in order.
   */
  after(session: SessionId, after: MessageId): readonly Mark[] {
    return (this.marks.get(session) ?? []).filter(mark => mark.after === after)
  }

  /**
   * Add a change before it is asked for, so it is there when the conversation is told anew. A second choice of a model
   * at the same place takes the place of the first.
   * @param session - the conversation.
   * @param mark - the change.
   * @param gone - messages that leave the conversation with it, and the changes after them.
   * @returns puts everything back, for a change that was not made.
   */
  add(session: SessionId, mark: Mark, gone: readonly MessageId[] = []): () => void {
    const before = this.marks.get(session)
    const isReplaced = (known: Mark): boolean => mark.kind === 'model' && known.kind === 'model' && known.after === mark.after
    const kept = (before ?? []).filter(known => !gone.includes(known.after) && !isReplaced(known))
    this.keep(session, [...kept, mark])
    return () => { this.keep(session, before) }
  }

  private keep(session: SessionId, marks: readonly Mark[] | undefined): void {
    if (marks === undefined) this.marks.delete(session)
    else this.marks.set(session, marks)
    storeMap(STORAGE_KEY, this.marks)
  }
}
