/** Messages and last occurrences shared by every card of a chat snapshot. */
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { CardReader } from './registry.ts'

type Nodes = ChatSnapshot['legacy']['nodes']

/** Index only recorded answers and completed fences. */
export class CardHistory {
  private readonly cache = new WeakMap<Nodes, ReturnType<CardHistory['collect']>>()

  constructor(private readonly reader: CardReader) {}

  private collect(nodes: Nodes) {
    const latest = new Map<string, number>()
    const messages: { seq: number; text: string }[] = []
    for (const node of nodes) {
      if (node.kind === 'user' || node.kind === 'steering') {
        messages.push({ seq: node.seq, text: node.content.map(part => part.type === 'text' ? part.text : '').join('') })
      }
      if (node.kind !== 'assistant') continue
      for (const block of node.blocks) {
        if (block.kind !== 'text') continue
        for (const [, lang, code] of block.text.matchAll(/^ {0,3}```([\w-]+)[^\n]*\n([\s\S]*?)^ {0,3}```\s*$/gmu)) {
          if (!lang || !code) continue
          const card = this.reader.readFence(lang.toLowerCase(), code.trimEnd(), false)
          if (card && 'key' in card && card.keyed) latest.set(card.key, node.seq)
        }
      }
    }
    return { latest, messages, after: new Map<number, readonly string[]>() }
  }

  /** Look up a single reply.
   * @param nodes - transcript. @param seq - reply sequence. @param key - subject. @returns later answers and freshness. */
  lookup(nodes: Nodes, seq: number | undefined, key?: string) {
    if (seq === undefined) return { laterMessages: [], isLatest: true }
    const index = this.cache.get(nodes) ?? this.collect(nodes)
    this.cache.set(nodes, index)
    const laterMessages = index.after.get(seq) ?? index.messages.filter(entry => entry.seq > seq).map(entry => entry.text)
    index.after.set(seq, laterMessages)
    return { laterMessages, isLatest: key === undefined || (index.latest.get(key) ?? seq) <= seq }
  }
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
