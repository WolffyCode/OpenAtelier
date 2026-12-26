/** Delivery identity and authorship of incoming agent messages, live and after reopening a page. */
import { expect, it } from 'vitest'
import type { TimelineEntry } from '../src/client.ts'
import { publicRows, TimelineRows } from '../src/rows.ts'
import { scripted } from './fake-paseo.ts'

const timestamp = '2026-12-20T00:00:00.000Z'
const text = 'Agent other (Someone) finished.'
const entry = (item: TimelineEntry['item']): TimelineEntry => ({ timestamp, seqStart: 3, seqEnd: 3, turnId: 'turn', item })

it.each([
  [{ id: 'another', title: 'Current' }, { sender: 'another', title: 'Current' }],
  [{ id: 'another', serverId: 'here' }, { sender: 'another', title: 'another' }],
  [{ id: 'another', serverId: 'away', title: 'Away' }, { title: 'Away' }],
])('uses the structured sender %o and keeps the delivery id across replay', (sender, source) => {
  const incoming = entry({
    type: 'tool_call', callId: 'paseo-agent-message:delivery', name: 'agent_message', status: 'completed', error: null,
    detail: { type: 'plain_text', text, label: 'Someone' }, agentMessage: { event: 'message', sender, text: 'An answer' },
  })
  const live = new TimelineRows('page', [], 2)
  live.fold(3, incoming.item, 'turn', Date.parse(timestamp))
  for (const rows of [live, new TimelineRows('page', [incoming], 3)]) {
    rows.serverId = 'here'
    const shown = publicRows(scripted, rows)
    expect(shown).toHaveLength(1)
    expect(shown[0]).toMatchObject({ id: 'page:3', turn: 'turn', order: 3 })
    expect(shown[0]?.item).toEqual({ kind: 'update', update: {
      sessionUpdate: 'agent_notice', event: 'message', messageId: 'delivery', text: 'An answer', ...source,
    } })
  }
})

it('leaves notification text pasted by a user in their own message', () => {
  const rows = new TimelineRows('page', [entry({ type: 'user_message', messageId: 'mine', text })], 3)
  expect(publicRows(scripted, rows)[0]?.item).toEqual({ kind: 'update', update: {
    sessionUpdate: 'user_message_chunk', messageId: 'mine', content: { type: 'text', text },
  } })
})
