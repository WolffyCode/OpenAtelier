/**
 * While a conversation is archived (S7), its input gives way to the bar the canvas draws in its place; while its host is
 * gone the input stays, with a line above it that says so (`connection-line.tsx`). The conversation's composer is taken over through DSH's
 * `conversation.composer` chain, which keeps the composer itself mounted but not drawn, so what was typed into it is
 * still there once the tab can be used again (S16 五); nothing in a hidden composer takes the keyboard. A request waiting
 * above the composer is taken over as well: a read-only tab approves nothing either. Which
 * conversations are read-only comes from `followReadOnlySessions`.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReadOnlySessionIds } from './read-only-sessions.ts'

/** After the bar of a subagent's conversation, which says itself that it can only be looked at. */
const COMPOSER_PRIORITY = 10

/** Before every request: a read-only tab shows none, whatever it asks. */
const REQUEST_PRIORITY = -10

/** What the composer's seat holds while taken over: nothing drawn; the card's strip below stands for the input. */
function ComposerAway() {
  return <div data-oa-composer-away='' hidden />
}

/** What stands in the place of a request while the conversation can only be looked at: nothing. */
function RequestAway() {
  return null
}

/**
 * Take over the composer of every archived conversation, and the requests of every one that can only be looked at, for as
 * long as it is.
 * @param ctx - the plugin's context: the slots.
 * @param archived - the conversations without an input.
 * @param readOnly - the conversations whose requests cannot be answered.
 * @returns the disposer.
 */
export function followReadOnlyComposers(
  ctx: Context, archived: HostObservable<ReadOnlySessionIds>, readOnly: HostObservable<ReadOnlySessionIds>,
): () => void {
  const release = [
    takeOver(archived, select => ctx.slots.register({ name: 'conversation.composer', priority: COMPOSER_PRIORITY, select }, ComposerAway)),
    takeOver(readOnly, select =>
      ctx.slots.register({ name: 'conversation.composer.request', priority: REQUEST_PRIORITY, select }, RequestAway)),
  ]
  return () => { for (const stop of release) stop() }
}

type Select = (props: ComposerChainProps) => object | null

function takeOver(held: HostObservable<ReadOnlySessionIds>, register: (select: Select) => () => void): () => void {
  let releaseTakeover = () => {}
  // A registration changing is what makes the conversation elect its composer again; its election reads only the
  // composer's own props, so the set it takes over is fixed per registration.
  const update = () => {
    const ids = held.getSnapshot()
    const previous = releaseTakeover
    releaseTakeover = ids.size === 0 ? () => {} : register(({ sessionId }) => sessionId !== undefined && ids.has(sessionId) ? {} : null)
    previous()
  }
  const stopFollowing = held.subscribe(update)
  update()
  return () => {
    stopFollowing()
    releaseTakeover()
  }
}
