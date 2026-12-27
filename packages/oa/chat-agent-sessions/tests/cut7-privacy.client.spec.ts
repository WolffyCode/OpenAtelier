/** A private answer never enters a DSH view, and service diagnostics keep only their public words. */
import { expect, it } from 'vitest'
import { timelinePage } from '@openatelier/backend-client/testing'
import type { AgentTimelineItem, ToolCallTimelineItem } from '@openatelier/backend-contract'
import { TimelineFold } from '../src/client/timeline-sync/fold.ts'
import { TurnLog } from '../src/client/timeline-sync/turns.ts'
import { RowTranscript } from '../src/client/transcript/timeline-transcript.ts'
import { timelineDictionaries } from '../src/client/transcript/locales.ts'
import { question } from './support/cut7-question.client.ts'

const marker = 'sk-TEST-NOT-A-KEY-123456'
const warning = `Request refused: ${marker} (retry later)`
const masked = 'Request refused: •••• (retry later)'
const tool: ToolCallTimelineItem = {
  type: 'tool_call', name: 'agent_errored', callId: 'test', status: 'completed', error: null,
  detail: { type: 'plain_text', text: warning },
}

function displayed(item: AgentTimelineItem) {
  const page = timelinePage([item])
  const rows = new TimelineFold().foldRows(page.epoch, page.entries)
  const transcript = new RowTranscript({ words: timelineDictionaries.zh, model: { provider: 'codex', model: 'test-model' } })
  return JSON.stringify(transcript.open(rows, new TurnLog()))
}

it('omits the whole answer block when just one of the Codex questions is secret', () => {
  const result = displayed(question)
  expect(result).toContain('Which mode?')
  expect(result).toContain('Enter code')
  expect(result).not.toContain('hidden-answer')
  expect(result).not.toContain('visible-answer')
})

it.each([
  ['failure title', { type: 'assistant_message', text: `[System Error] ${warning}` }],
  ['original diagnostics', { type: 'assistant_message', text: `[System Error] denied\n\n${warning}` }],
  ['error notification', { type: 'error', message: warning }],
  ['Codex retry', { ...tool, name: 'retry', metadata: { source: 'codex_stream_retry' } }],
  ['child status line', tool],
  ['child notification', { ...tool, agentMessage: { event: 'finished', sender: { id: 'other' }, text: warning } }],
] satisfies [string, AgentTimelineItem][])('redacts only credential-like text in a %s', (_, item) => {
  const result = displayed(item)
  expect(result.includes(marker)).toBe(false)
  expect(result).toContain(masked)
})

it('keeps actual incoming messages, assistant prose and reasoning intact', () => {
  expect(displayed({ ...tool, agentMessage: { event: 'message', sender: { id: 'other' }, text: warning } })).toContain(marker)
  expect(displayed({ type: 'assistant_message', text: warning })).toContain(marker)
  expect(displayed({ type: 'reasoning', text: warning })).toContain(marker)
})

it('does not expose a secret answer repeated by the failed question', () => {
  const result = displayed({ ...question, status: 'failed', error: { message: 'hidden-answer' } })
  expect(result).toContain('Enter code')
  expect(result).not.toContain('hidden-answer')
})
