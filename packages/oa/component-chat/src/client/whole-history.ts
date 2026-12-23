import type { Context } from '@deepseek-ai/cordis'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { ConversationTarget } from '../contract.ts'

/** Rest between two pages, in which the window draws, takes keys, and may close the search. */
const PAGE_REST_MS = 30

/**
 * Read a conversation's history back to its start, a page at a time.
 * @param ctx - the plugin's context: the Sessions.
 * @param target - the conversation.
 * @param signal - stops reading after the page on its way.
 * @returns whether all of it is there now.
 */
export async function readWholeHistory(ctx: Pick<Context, 'sessions'>, target: ConversationTarget, signal: AbortSignal): Promise<boolean> {
  // eslint-disable-next-line typescript/no-unnecessary-condition -- Plugins add target kinds outside this TS project.
  if (target.type !== 'session') return true
  const session = ctx.sessions.binding(toDshSessionId(target.session))?.session
  if (session === undefined) return false
  while (!signal.aborted) {
    if (!session.getSnapshot().hasMore) return true
    // Joins a page the reader scrolled for; does nothing while a jump to a turn reads its own.
    await session.loadOlder()
    const { hasMore, historyLoadStatus, openState } = session.getSnapshot()
    if (!hasMore) return true
    if (historyLoadStatus === 'error' || openState !== 'open') return false
    await new Promise((resolve) => { setTimeout(resolve, PAGE_REST_MS) })
  }
  return false
}
