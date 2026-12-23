import type { Context } from '@deepseek-ai/cordis'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { ConversationTarget } from '../contract.ts'

/** Rest before asking again while a page the reader scrolled for is still on its way. */
const PAGE_WAIT_MS = 100

/**
 * Read a conversation's history back to its start.
 * @param ctx - the plugin's context: the Sessions.
 * @param target - the conversation.
 * @param signal - stops reading.
 * @returns whether all of it is there now.
 */
export async function readWholeHistory(ctx: Pick<Context, 'sessions'>, target: ConversationTarget, signal: AbortSignal): Promise<boolean> {
  // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
  if (target.type !== 'session') return true
  const session = ctx.sessions.binding(toDshSessionId(target.session))?.session
  if (session === undefined) return false
  while (!signal.aborted) {
    const { hasMore, loadingOlder } = session.getSnapshot()
    if (!hasMore) return true
    await session.loadThrough(SessionSeq(0))
    const after = session.getSnapshot()
    if (!after.hasMore) return true
    // Someone else's page was in the way; anything else that leaves history behind is a failure.
    if (!loadingOlder && !after.loadingOlder) return false
    await new Promise((resolve) => { setTimeout(resolve, PAGE_WAIT_MS) })
  }
  return false
}
