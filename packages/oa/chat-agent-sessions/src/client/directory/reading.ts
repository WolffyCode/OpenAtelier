/** Unread replies of the directory's Sessions, on the status every list, tab and notice reads. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ReadingSource } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'

/** Tells which Sessions have a reply the user has not seen, and has the directory know once it is on screen. */
export class AgentReading implements ReadingSource {
  readonly unread = createSnapshotStore<ReadonlyMap<SessionId, { readonly failed: boolean }>>(new Map())
  /** Asked for already; the list tells when it is done. */
  private readonly acknowledged = new Set<SessionId>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param refOf - a Session's address in the directory.
   */
  constructor(private readonly ctx: Context, private readonly refOf: (session: SessionId) => SessionRef) {}

  /** Take in the Sessions as the directory lists them now. */
  update(entries: ReadonlyMap<SessionId, SessionEntry>): void {
    const unread = new Map([...entries].filter(([, entry]) => entry.unread).map(([id, entry]) => [id, { failed: entry.status === 'error' }]))
    for (const id of this.acknowledged) if (!unread.has(id)) this.acknowledged.delete(id)
    const before = this.unread.getSnapshot()
    const isSame = before.size === unread.size && [...unread].every(([id, { failed }]) => before.get(id)?.failed === failed)
    if (!isSame) this.unread.set(unread)
  }

  acknowledge(session: SessionId): void {
    if (this.acknowledged.has(session)) return
    this.acknowledged.add(session)
    this.ctx.remote.oaSessionIndex.markRead(this.refOf(session)).then((result) => {
      if (!result.ok) throw result.error
    }).catch((error: unknown) => {
      // The next change of the list asks again.
      this.acknowledged.delete(session)
      console.warn('[agent-sessions] a conversation could not be marked as read', error)
    })
  }
}
