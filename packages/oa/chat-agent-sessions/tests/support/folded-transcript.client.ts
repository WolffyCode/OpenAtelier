/** A transcript folded by the conversation assembler, as the window folds it: what the events of one are worth shows only there. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { chatViewDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts'
import { ConversationNodeAssembler, type ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ConversationItem, ItemId, MessageId, Page, Row, TurnId } from '@openatelier/agent-contracts/public'
import { RowTranscript, type TranscriptChange } from '../../src/client/transcript/transcript.ts'
import { transcriptContext } from './transcript-context.client.ts'

type Times = Pick<Row, 'startedAt' | 'endedAt'>

let order = 0
/** A row of a turn, placed after every row made before it. */
export function row(id: string, item: ConversationItem, turn: string, times: Times = {}): Row {
  order += 1
  return { id: brandString<ItemId>(id), turn: brandString<TurnId>(turn), order, item, ...times }
}

const said = (by: 'user' | 'agent') => (turn: string, startedAt: number): Row => row(`${turn}-${by}`, { kind: 'update', update: {
  sessionUpdate: `${by}_message_chunk`, messageId: brandString<MessageId>(`${turn}-${by}`), content: { type: 'text', text: by },
} }, turn, { startedAt })
/** What the user asks to begin a turn. */
export const asked = said('user')
/** What the agent says in a turn. */
export const replied = said('agent')

/**
 * Open a conversation; what comes later goes through the same dispatch.
 * @param definitions - what folds its events.
 * @param rows - the history.
 * @param turn - the turn under way.
 * @returns the transcript, a way to take in what it tells, and what the window then shows.
 */
export function foldedTranscript(
  definitions: readonly ConversationNodeDefinition[], rows: Row[] = [], turn: Page['state']['turn'] = null,
) {
  const transcript = new RowTranscript(transcriptContext, { seq: 0, turn: 1 })
  const assembler = new ConversationNodeAssembler(
    { entries: () => definitions, fallbackEntry: () => undefined }, { entries: () => [chatViewDefinition] },
  )
  const { events } = transcript.open({ state: { turn }, rows })
  assembler.replaceWindow(events.map(event => ({ type: 'event', event }) as SessionEventLikeEntry), false)
  assembler.activateTarget('chat')
  return {
    events, transcript,
    take: (change: TranscriptChange) => {
      for (const frame of change ?? []) if (frame.type === 'event') assembler.append(frame as SessionEventLikeEntry)
    },
    chat: () => {
      assembler.flush()
      return assembler.snapshot('chat') as ChatSnapshot
    },
  }
}
