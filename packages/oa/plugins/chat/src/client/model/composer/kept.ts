import type { ChatState } from '../types.ts'
import type { ComposerState, HeldMessage, KeptMessage } from './types.ts'

/** What is still in the queue is sent from there. Offering it here as well could send it twice, so until the queue is known it waits. */
function isQueued({ step, queuedId }: KeptMessage, queue: ComposerState['queue']) {
  return step === 'withdrawing' && (!queue?.data || queue.data.byId.has(queuedId!))
}

type Saved = Pick<ComposerState, 'kept' | 'unchecked'>

/** A receipt still to be read is pending even before bootstrap and when another window submitted it. */
export function pendingCreation({ kept, unchecked }: Saved) {
  return kept.find(message => message.creation && message.step === 'sent' && message.id !== unchecked)
}

/** What the user has to decide about, newest first. */
export function waitingMessages(composer: Saved & Pick<ComposerState, 'queue'>): HeldMessage[] {
  const pending = pendingCreation(composer)
  return composer.kept.filter(message => message !== pending && !message.active && !isQueued(message, composer.queue)).reverse()
}

/** First messages without a conversation, oldest first. They stay where they were sent until the user decides. */
export function failedFirst({ session, composer }: ChatState): HeldMessage[] {
  if (session.target) return []
  return waitingMessages(composer).filter(message => message.step !== 'unsent').reverse()
}

/** The conversation service went away while it was asked for the conversation. */
export const interruptedCode = 'DAEMON_CONNECTION_LOST'
/** The backend has no record of the request. */
export const undeliveredCode = 'oa:chat.undelivered'

/** The same words in every window and after a reload, except for what a provider said to this window. */
export function failureText({ step, failure, reason }: HeldMessage): string {
  const code = failure?.code
  if (step === 'sent') return code === interruptedCode ? '对话服务已断开，没确认送到' : '没确认送到'
  switch (code) {
    case interruptedCode: return '对话服务已断开，第一句没送到。'
    case undeliveredCode: return '第一句没送到。'
    case 'oa:error.disconnected':
    case 'oa:error.offline': return '连接断了，请核对后重试。'
    case 'oa:error.timeout':
    case 'DAEMON_REQUEST_TIMEOUT': return '没有回音，请核对后重试。'
    default: return reason ?? '消息未送达，请核对后重试。'
  }
}

export function hasTwoDrafts(composer: Pick<ComposerState, 'kept' | 'queue'>) {
  return waitingMessages(composer).length >= 2
}

/** A file that is not stored yet cannot move to another message, so the drafts cannot trade places. */
export function canRestore(composer: ComposerState) {
  return waitingMessages(composer).length > 0 && composer.attachments.every(item => item.attachment)
}
