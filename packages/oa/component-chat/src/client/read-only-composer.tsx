/**
 * While a conversation's tab can be looked at but not used (S16 三 offline, S7 archived), its input gives way to the
 * strip the canvas draws at the card's foot. The conversation's composer is taken over through DSH's
 * `conversation.composer` chain, which keeps the composer itself mounted but not drawn, so what was typed into it is
 * still there once the tab can be used again (S16 五); nothing in a hidden composer takes the keyboard. Which
 * conversations are read-only comes from the canvas's tab states (`tabStatusOf`), not judged again here.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isReadOnly, type ComponentId } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { CanvasSessions } from './sessions.ts'

/** Above an approval waiting in the conversation (ui-approval's 1): a read-only tab approves nothing either. */
const TAKEOVER_PRIORITY = 10

/** What the composer's seat holds while taken over: nothing drawn; the card's strip below stands for the input. */
function ComposerAway() {
  return <div data-oa-composer-away='' hidden />
}

function sameIds(left: ReadonlySet<SessionId>, right: ReadonlySet<SessionId>): boolean {
  return left.size === right.size && [...left].every(id => right.has(id))
}

/**
 * Take over the composer of every conversation whose open tab is read-only, for as long as it is.
 * @param ctx - the plugin's context: the canvas and the slots.
 * @param sessions - the conversation tabs.
 * @returns the disposer.
 */
export function followReadOnlyComposers(ctx: Context, sessions: CanvasSessions): () => void {
  const statusFollows = new Map<ComponentId, () => void>()
  let taken: ReadonlySet<SessionId> = new Set()
  let releaseTakeover = () => {}
  const readOnlySessions = (): ReadonlySet<SessionId> => new Set(sessions.conversationTabs()
    .filter(tab => tab.isOpen && isReadOnly(ctx.canvas.tabStatusOf(tab.componentId).getSnapshot()))
    .map(tab => toDshSessionId(tab.target.session)))
  // A registration changing is what makes the conversation elect its composer again; its election reads only the
  // composer's own props, so the set it takes over is fixed per registration.
  const takeOver = (ids: ReadonlySet<SessionId>) => {
    const previous = releaseTakeover
    releaseTakeover = ids.size === 0 ? () => {} : ctx.slots.register({
      name: 'conversation.composer',
      priority: TAKEOVER_PRIORITY,
      select: ({ sessionId }: ComposerChainProps) => sessionId !== undefined && ids.has(sessionId) ? {} : null,
    }, ComposerAway)
    previous()
  }
  const update = () => {
    const next = readOnlySessions()
    if (sameIds(next, taken)) return
    taken = next
    takeOver(next)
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
    releaseTakeover()
  }
}
