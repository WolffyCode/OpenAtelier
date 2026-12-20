/** Fixed Escape routing into the current Conversation turn's scoped cancellation. */
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { UiSession } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/**
 * Subscribe fixed input to the same Session cancellation used by the stop button: one Escape in the focused Chat or
 * Composer stops its live turn. The press arrives after local controls, so an Escape a menu, popup, editor overlay or
 * composition consumed never stops, and neither does one under an open modal or while the Session waits on the user.
 * @param shortcuts - window keyboard arbitration.
 * @param sessions - live Session identities and lifecycle sources.
 * @param openTurn - stable current-turn source for a live Session binding.
 * @param uiSession - effective pending interaction of each Session.
 * @param cancel - scoped stop operation that preserves Queue and reports failures.
 * @returns disposer releasing the input subscription.
 */
export function installStopShortcut(
  shortcuts: Pick<Shortcuts, 'observeFixedInput'>,
  sessions: ISessions,
  openTurn: (binding: SessionBinding) => ObservableSnapshot<number | undefined>,
  uiSession: UiSession,
  cancel: (sessionId: SessionId) => void,
): () => void {
  return shortcuts.observeFixedInput((input) => {
    const { gesture, context } = input
    const isPlainEscape = gesture.code === 'Escape' && !gesture.repeat && !gesture.composing && !gesture.defaultPrevented
      && !gesture.control && !gesture.alt && !gesture.shift && !gesture.meta
    if (!isPlainEscape || context.modal !== null || context.region === 'terminal' || context.target === null) return
    const target = context.target
    const occurrence = target.closest<HTMLElement>('[data-conversation-session]')
    const region = target.closest('[data-conversation-region]')
    if (occurrence === null || region === null || !occurrence.contains(region)
      || target.closest('[data-approval-key], iframe, .xterm, [inert]') !== null) return
    const sessionId = occurrence.dataset.conversationSession as SessionId
    const binding = sessions.binding(sessionId)
    if (binding === undefined) return
    const session = binding.session.getSnapshot()
    const isStoppableChild = session.subagent === null || session.subagent.address.mode === 'continuable'
    const awaitsUser = uiSession.pendingInteractions.getSnapshot().get(sessionId) !== undefined
    if (!session.running || session.removed || !isStoppableChild || awaitsUser) return
    if (openTurn(binding).getSnapshot() === undefined) return
    input.consume()
    cancel(sessionId)
  })
}
