/** A message that left the queue to be changed, on its way into the composer. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MessageDraft } from '../transcript/message.ts'

/**
 * Put a message into the composer, in place of what is in it. The composer may be sending just then, and the queue does not hold
 * the message any more, so it waits for that to end.
 * @param ctx - scope with the conversation service.
 * @param binding - the conversation.
 * @param draft - the message.
 * @param files - receipts returned by the queue.
 * @returns once the composer has it.
 */
export async function putInComposer(ctx: Context, binding: SessionBinding, { text, images }: MessageDraft,
  files: readonly Parameters<Context['conversation']['restoreFile']>[0][] = []): Promise<void> {
  const { conversation } = ctx
  const input = conversation.input.for(binding.ctx)
  const isPut = (): boolean => conversation.input.requestDraftInitialization(binding, {
    prompt: text, whenDraftExists: 'replace', releaseAttachments: true,
  }) === 'applied'
  if (!isPut()) {
    await new Promise<void>((resolve) => {
      let isOver = false
      const stop = input.state.subscribe(() => {
        // Not from within the change that is being told.
        queueMicrotask(() => {
          if (isOver || !isPut()) return
          isOver = true
          stop()
          resolve()
        })
      })
    })
  }
  if (images.length || files.length) conversation.takeAttachments(binding, [
    ...conversation.createDrafts(binding.sessionId, images, false), ...files.map(file => conversation.restoreFile(file)),
  ])
  input.focus()
}
