/** Late turn facts folded by the conversation assembler, which is what the window reads the clock of a turn from. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { turnClock } from '@deepseek-ai/dsh-client-ui-chat/src/client/chat/message-chrome.ts'
import { chatViewDefinition } from '@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/chat-snapshot-builder.ts'
import { ConversationNodeAssembler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ConversationItem, ItemId, MessageId, Page, Row, TurnId } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { RowTranscript, type TranscriptChange } from '../src/client/transcript/transcript.ts'
import { CLOCK_EVENT, turnClockDefinition } from '../src/client/transcript/turn-clock.ts'
import { transcriptContext } from './support/transcript-context.client.ts'

let order = 0
function row(id: string, item: ConversationItem, turn: string, times: Pick<Row, 'startedAt' | 'endedAt'> = {}): Row {
  order += 1
  return { id: brandString<ItemId>(id), turn: brandString<TurnId>(turn), order, item, ...times }
}
const asked = (turn: string, startedAt: number) => row(`${turn}-asked`, { kind: 'update', update: {
  sessionUpdate: 'user_message_chunk', messageId: brandString<MessageId>(`${turn}-asked`), content: { type: 'text', text: 'go' },
} }, turn, { startedAt })
const replied = (turn: string, startedAt: number) => row(`${turn}-replied`, { kind: 'update', update: {
  sessionUpdate: 'agent_message_chunk', messageId: brandString<MessageId>(`${turn}-replied`), content: { type: 'text', text: 'ok' },
} }, turn, { startedAt })
const failed = (turn: string, endedAt: number) => row(`${turn}-failed`, { kind: 'error', code: 'turn-failed', message: 'Lost' }, turn, { endedAt })
const ended = (turn: string, reason: 'end_turn' | 'cancelled', times: Pick<Row, 'startedAt' | 'endedAt'>) =>
  row(`${turn}-ended`, { kind: 'turn-end', reason }, turn, times)

/** A conversation as its window opens it; what comes later goes through the same dispatch. */
function opened(rows: Row[], turn: Page['state']['turn'] = null) {
  const transcript = new RowTranscript(transcriptContext, { seq: 0, turn: 1 })
  const assembler = new ConversationNodeAssembler(
    { entries: () => [turnClockDefinition], fallbackEntry: () => undefined }, { entries: () => [chatViewDefinition] },
  )
  const { events } = transcript.open({ state: { turn }, rows })
  assembler.replaceWindow(events.map(event => ({ type: 'event', event }) as SessionEventLikeEntry), false)
  assembler.activateTarget('chat')
  const take = (change: TranscriptChange) => {
    for (const frame of change ?? []) if (frame.type === 'event') assembler.append(frame as SessionEventLikeEntry)
  }
  const clockOf = (number: number) => {
    assembler.flush()
    const location = (assembler.snapshot('chat') as ChatSnapshot).timeline.turns.get(number)
    return location && turnClock(location)
  }
  return { events, transcript, take, clockOf }
}

it('opens the history of a turn that failed, whose end is reported after the failure closed it', () => {
  const { events, clockOf } = opened([asked('one', 1000), failed('one', 3000), ended('one', 'end_turn', { startedAt: 1200, endedAt: 4200 })])
  expect(events.some(({ type }) => type === CLOCK_EVENT)).toBe(true)
  expect(clockOf(1)).toMatchObject({ startedAt: 1200, endedAt: 4200, duration: 3000 })
})

it('takes a stop and the real times that come after the turn was closed', () => {
  const { transcript, take, clockOf } = opened([asked('one', 1000), replied('one', 2000)], { id: brandString<TurnId>('one'), startedAt: 1000 })
  take(transcript.state({ turn: null }))
  take(transcript.upsert(asked('two', 20_000)))
  take(transcript.upsert(ended('one', 'cancelled', { startedAt: 1500, endedAt: 9500 })))
  expect(clockOf(1)).toMatchObject({ startedAt: 1500, endedAt: 9500, duration: 8000, stoppedByUser: true })
  expect(clockOf(2)).toMatchObject({ startedAt: 20_000, endedAt: undefined, stoppedByUser: false })
})

it('takes a start that is reported after the prompt', () => {
  const { transcript, take, clockOf } = opened([])
  take(transcript.upsert(asked('provisional', 1000)))
  expect(clockOf(1)).toMatchObject({ startedAt: 1000 })
  take(transcript.state({ turn: { id: brandString<TurnId>('real'), startedAt: 7000 } }))
  expect(clockOf(1)).toMatchObject({ startedAt: 7000 })
  take(transcript.upsert(ended('real', 'end_turn', { endedAt: 12_000 })))
  expect(clockOf(1)).toMatchObject({ startedAt: 7000, endedAt: 12_000, duration: 5000 })
})

it('keeps a start reported alone when the end comes alone after it', () => {
  const { transcript, take, clockOf } = opened([])
  take(transcript.upsert(asked('real', 1000)))
  take(transcript.state({ turn: { id: brandString<TurnId>('real'), startedAt: 7000 } }))
  take(transcript.upsert(replied('real', 8000)))
  take(transcript.state({ turn: null }))
  take(transcript.upsert(ended('real', 'cancelled', { endedAt: 12_000 })))
  expect(clockOf(1)).toMatchObject({ startedAt: 7000, endedAt: 12_000, duration: 5000, stoppedByUser: true })
})
