import type { FinalAssistantChatData } from '../contract/chat-nodes.ts'

/**
 * Collect the reply text for a Turn’s copy action.
 * @param replies - finalized Assistant steps in transcript order for a single Turn.
 * @returns original Markdown once per message, including replies hidden by process folding.
 */
export function assistantText(replies: readonly FinalAssistantChatData[]): string {
  const seen = new Set<string | number>()
  const parts: string[] = []
  for (const { finalNode, blocks } of replies) {
    const id = finalNode.messageId ?? finalNode.seq
    if (seen.has(id)) continue
    const text = blocks.flatMap(block => block.kind === 'text' ? [block.text] : []).join('')
    if (text.trim() === '') continue
    seen.add(id)
    parts.push(text)
  }
  return parts.join('\n\n')
}
