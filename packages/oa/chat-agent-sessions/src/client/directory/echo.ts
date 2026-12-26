/** A message on its way, as the conversation shows it before the Host has it. */
import type { SessionBinding, SubmissionHandle } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerMessage } from '@deepseek-ai/dsh-client-ui-conversation/client'

/**
 * Show a message at once: an agent may take seconds to start, and the user is to see that it left.
 * @param binding - the conversation.
 * @param message - the message, with its way into the turn.
 * @returns what ends it.
 */
export function showOnItsWay({ session }: SessionBinding, { text, attachments, mode }: Pick<ComposerMessage, 'text' | 'attachments' | 'mode'>): SubmissionHandle {
  const images = attachments.flatMap(attachment => attachment.kind === 'image' ? [attachment] : [])
  const echo = session.beginSubmission({
    mode, text, attachments: images.map(({ previewUrl, file: { name }, width, height }) => ({
      type: 'image', value: {
        previewUrl, ...name === '' ? {} : { name }, ...width === undefined ? {} : { width }, ...height === undefined ? {} : { height },
      },
    })),
  })
  echo.show()
  return echo
}
