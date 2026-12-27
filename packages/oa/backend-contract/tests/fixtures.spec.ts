import { AgentSnapshotPayloadSchema, AgentStreamMessageSchema, FetchAgentTimelineResponseMessageSchema } from '@getpaseo/protocol/messages'
import { expect, it } from 'vitest'
import { agentSnapshot, timelinePage, timelineRow } from '@openatelier/backend-client/testing'

it('Paseo accepts the values that tests are written with', () => {
  const row = { type: 'assistant_message', text: 'hello' } as const
  const page = { type: 'fetch_agent_timeline_response', payload: timelinePage([row]) }
  const emptyPage = { type: 'fetch_agent_timeline_response', payload: timelinePage([]) }
  expect(AgentSnapshotPayloadSchema.safeParse(agentSnapshot()).error).toBeUndefined()
  expect(AgentStreamMessageSchema.safeParse(timelineRow(row, 1)).error).toBeUndefined()
  expect(FetchAgentTimelineResponseMessageSchema.safeParse(page).error).toBeUndefined()
  expect(FetchAgentTimelineResponseMessageSchema.safeParse(emptyPage).error).toBeUndefined()
})
