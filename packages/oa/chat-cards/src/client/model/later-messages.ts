/** What the user wrote after a fence. A card that asks reads its answer from there, so nothing else has to be kept. */
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'

/**
 * Read the user's messages after the reply that holds a fence.
 * @param chat - the conversation.
 * @param fence - the fence's body.
 * @returns the messages, oldest first; none when the reply is not loaded.
 */
export function messagesAfter(chat: ChatSnapshot, fence: string): readonly string[] {
  const { nodes } = chat.legacy
  const at = nodes.findLastIndex(node => node.kind === 'assistant'
    && node.blocks.some(block => block.kind === 'text' && block.text.includes(fence)))
  if (at === -1) return []
  return nodes.slice(at + 1).flatMap(node => node.kind === 'user'
    ? [node.content.map(part => part.type === 'text' ? part.text : '').join('')]
    : [])
}

/**
 * Whether two lists hold the same texts.
 * @param left - one list.
 * @param right - the other.
 * @returns whether they are alike.
 */
export function isSameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((text, index) => text === right[index])
}
