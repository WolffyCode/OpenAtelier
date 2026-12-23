/**
 * What the model is told around the words one Agent sends another.
 *
 * @module @deepseek-ai/dsh-subagent/agent-message-text
 */

/** One block of a message, as far as its words are concerned. */
interface WordBlock {
  readonly type: string
  readonly text?: string
}

/** Told at the end of a child's first task when its parent gets the result by itself. */
export const RESULT_DELIVERY_GUIDANCE = 'Your final answer is delivered automatically if your '
  + 'parent is still online. Include the result and relevant evidence in that answer; the parent does not '
  + 'receive your full transcript, tool output, or reasoning. If your last action is a message to your '
  + 'parent, the completion notice omits your final answer; include the result and relevant evidence in that message.'

const SENDER_LINE = /^Agent .+ sent a message: $/u

/**
 * Name the sender above a message.
 * @param senderName - the sender's model-facing name in its subagent tree.
 * @returns the line the recipient's model reads first.
 */
export function senderLine(senderName: string): string {
  return `Agent ${senderName} sent a message: `
}

/**
 * Take what the sender wrote out of a message as the recipient's log keeps it.
 * @param content - the message's blocks.
 * @returns the blocks without the line that names the sender and without the guidance after them.
 */
export function writtenContent<Block extends WordBlock>(content: readonly Block[]): readonly Block[] {
  const start = SENDER_LINE.test(content[0]?.text ?? '') ? 1 : 0
  const end = content.at(-1)?.text === RESULT_DELIVERY_GUIDANCE ? -1 : content.length
  return content.slice(start, end)
}
