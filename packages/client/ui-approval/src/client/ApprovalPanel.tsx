/** Adapter of the shared card for one pending tool-approval waterfall, above the composer. */
import type { ApprovalComposerProps } from './contract/slots.ts'

/**
 * Render the shared card using the tool approval's one-shot decision policy.
 * @param props Selector-matched request and standard Slot props.
 * @returns The approval card.
 */
export function ApprovalPanel(props: ApprovalComposerProps) {
  const approval = props.matched
  const waiting = props.useWaitingCounts(counts => counts.get(approval.sessionId)) ?? 1
  const reason = approval.displayReason === undefined ? approval.reason : props.resolveReason(approval.displayReason)
  return props.renderFactorySlot('conversation.approval.card', {
    requestKey: approval.key,
    title: reason ?? props.t('escalation', { toolName: approval.toolName }),
    ...(approval.callId === undefined ? {} : { callId: approval.callId }),
    ...approval.presentation,
    waitingAfter: waiting - 1,
    canAnswer: () => approval.answerable,
    onAllow: choiceId => approval.answer('allowed-once', choiceId === undefined ? {} : { choiceId }),
    onReject: note => approval.answer('rejected', note === undefined ? {} : { note }),
  })
}
