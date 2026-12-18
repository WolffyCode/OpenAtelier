/**
 * Which conversations can be looked at but not used: those whose open tab is read-only (S16 三 offline, S7 archived).
 * It comes from the canvas's tab states (`tabStatusOf`, `isReadOnly`), not judged again here; the composer takeover
 * and the selection hold both read this one set.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isReadOnly, type ComponentId } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { CanvasSessions } from './sessions.ts'

/** The DSH sessions of the conversations whose open tab is read-only. */
export type ReadOnlySessionIds = ReadonlySet<SessionId>

function sameIds(left: ReadOnlySessionIds, right: ReadOnlySessionIds): boolean {
  return left.size === right.size && [...left].every(id => right.has(id))
}

/**
 * Keep the read-only conversations in a store while the tabs and their states change; the store changes only when the
 * set does.
 * @param ctx - the plugin's context: the canvas.
 * @param sessions - the conversation tabs.
 * @param store - where the set is kept.
 * @returns the disposer.
 */
export function followReadOnlySessions(
  ctx: Context, sessions: CanvasSessions, store: SnapshotStore<ReadOnlySessionIds>,
): () => void {
  const statusFollows = new Map<ComponentId, () => void>()
  const update = () => {
    const next = new Set(sessions.conversationTabs()
      .filter(tab => tab.isOpen && isReadOnly(ctx.canvas.tabStatusOf(tab.componentId).getSnapshot()))
      .map(tab => toDshSessionId(tab.target.session)))
    if (!sameIds(next, store.getSnapshot())) store.set(next)
  }
  const followTabs = () => {
    const ids = new Set(sessions.conversationTabs().map(tab => tab.componentId))
    for (const [id, stop] of statusFollows) {
      if (ids.has(id)) continue
      stop()
      statusFollows.delete(id)
    }
    for (const id of ids) {
      if (!statusFollows.has(id)) statusFollows.set(id, ctx.canvas.tabStatusOf(id).subscribe(update))
    }
    update()
  }
  const stopComponents = ctx.canvas.components.subscribe(followTabs)
  followTabs()
  return () => {
    stopComponents()
    for (const stop of statusFollows.values()) stop()
    statusFollows.clear()
  }
}
