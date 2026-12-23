/** One-sentence notes an agent adds to its reply in `oa-note` fences, for the cards of the commands it ran. */
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { CardNote } from '../../contract.ts'
import { fieldsOf, lineOf, listOf } from './fields.ts'
import { readJson } from './json.ts'

/** The language word of the notes' fence. */
export const NOTES_LANGUAGE = 'oa-note'
const NOTES_FENCE = /^```oa-note[^\n]*\n([\s\S]*?)^```/gmu

/**
 * Read the notes of a reply: `[{"about": "…", "text": "…"}]` in each fence.
 * @param reply - the reply's text.
 * @returns the notes that say what they are about.
 */
export function notesIn(reply: string): readonly CardNote[] {
  return [...reply.matchAll(NOTES_FENCE)].flatMap(([, body = '']) => listOf(readJson(body, false)).flatMap((item) => {
    const fields = fieldsOf(item)
    const about = lineOf(fields.about)
    const text = lineOf(fields.text)
    return about === undefined || text === undefined ? [] : [{ about, text }]
  }))
}

/**
 * Join what the agent wrote in one turn.
 * @param chat - the conversation.
 * @param turn - the turn's number.
 * @returns the text.
 */
export function replyOf(chat: ChatSnapshot, turn: number): string {
  return chat.legacy.nodes
    .flatMap(node => node.kind === 'assistant' && node.turn === turn ? node.blocks : [])
    .map(block => block.kind === 'text' ? block.text : '')
    .join('\n')
}
