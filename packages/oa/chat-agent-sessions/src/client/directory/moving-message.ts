/** The message that takes its conversation to somebody else, on its way out of the composer. */
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment/types'
import type { ComposerMessage, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import { showOnItsWay } from './echo.ts'

/**
 * Send it as one that waits for the end of the turn, whatever Enter does otherwise: it never joins a turn of the agent that is
 * left, and so is not shown in it either.
 * @param binding - the conversation.
 * @param message - what the user sent.
 * @param conversation - owner of uploaded drafts.
 * @returns whether it left; the Session has the reason when it did not.
 */
export async function sendMoving(binding: SessionBinding, { text, attachments, signal }: ComposerMessage,
  conversation?: import('@deepseek-ai/cordis').Context['conversation']): Promise<SubmitOutcome> {
  const echo = showOnItsWay(binding, { text, attachments, mode: 'queue' })
  const files = []
  for (const attachment of attachments) {
    if (attachment.kind !== 'file') continue
    const receipt = conversation?.fileReceipt(attachment.id)
    if (!receipt) return { kind: 'error' }
    files.push({ type: 'file' as const, receiptId: receipt.receiptId })
  }
  const images = await Promise.all(attachments.flatMap(attachment => attachment.kind === 'image' ? [attachment.file] : []).map(async file => ({
    type: 'image' as const, mediaType: file.type as ImageMediaType, data: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
    ...file.name === '' ? {} : { name: file.name },
  })))
  const result = await binding.session.prompt([...images, ...files, ...text === '' ? [] : [{ type: 'text' as const, text }]], 'queue', signal, echo.requestId)
  return { kind: result.ok ? 'success' : 'error' }
}
