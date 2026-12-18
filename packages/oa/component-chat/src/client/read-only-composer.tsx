/**
 * While a conversation's tab can be looked at but not used (S16 三 offline, S7 archived), its input gives way to the
 * strip the canvas draws at the card's foot. The conversation's composer is taken over through DSH's
 * `conversation.composer` chain, which keeps the composer itself mounted but not drawn, so what was typed into it is
 * still there once the tab can be used again (S16 五); nothing in a hidden composer takes the keyboard. Which
 * conversations are read-only comes from `followReadOnlySessions`.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReadOnlySessionIds } from './read-only-sessions.ts'

/** Above an approval waiting in the conversation (ui-approval's 1): a read-only tab approves nothing either. */
const TAKEOVER_PRIORITY = 10

/** What the composer's seat holds while taken over: nothing drawn; the card's strip below stands for the input. */
function ComposerAway() {
  return <div data-oa-composer-away='' hidden />
}

/**
 * Take over the composer of every conversation whose open tab is read-only, for as long as it is.
 * @param ctx - the plugin's context: the slots.
 * @param readOnly - the read-only conversations.
 * @returns the disposer.
 */
export function followReadOnlyComposers(ctx: Context, readOnly: HostObservable<ReadOnlySessionIds>): () => void {
  let releaseTakeover = () => {}
  // A registration changing is what makes the conversation elect its composer again; its election reads only the
  // composer's own props, so the set it takes over is fixed per registration.
  const takeOver = () => {
    const ids = readOnly.getSnapshot()
    const previous = releaseTakeover
    releaseTakeover = ids.size === 0 ? () => {} : ctx.slots.register({
      name: 'conversation.composer',
      priority: TAKEOVER_PRIORITY,
      select: ({ sessionId }: ComposerChainProps) => sessionId !== undefined && ids.has(sessionId) ? {} : null,
    }, ComposerAway)
    previous()
  }
  const stopFollowing = readOnly.subscribe(takeOver)
  takeOver()
  return () => {
    stopFollowing()
    releaseTakeover()
  }
}
