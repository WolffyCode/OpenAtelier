import type { AgentTimelinePromptIndexPayload } from '@openatelier/backend-contract'
import { expect, it, vi } from 'vitest'
import { PromptOutline } from '../src/client/history/prompt-outline.ts'
import { rewindPrompts } from '../src/client/rewind/prompts.ts'

const index: AgentTimelinePromptIndexPayload = {
  agentId: 'agent', requestId: 'request', error: null, epoch: 'e',
  prompts: [2, 5, 6, 10, 11, 15].map(seq => ({ seq, preview: 'Repeated question', timestamp: String(seq) })),
}
const change = { agentId: 'agent', epoch: 'e', retirements: [{ retireFromSeq: 5, seq: 8 }, { retireFromSeq: 10, seq: 12 }] }

it('removes retired prompts from the rail and cancels obsolete lookups and jumps within the same epoch', async () => {
  const outline = new PromptOutline()
  await outline.refresh(index.epoch, async () => index)
  const page = Promise.withResolvers<string>()
  const reveal = vi.fn(() => false)
  const jump = outline.jump('e', 5, reveal, () => page.promise)
  const stale = outline.refresh(index.epoch, async () => index)
  const prompts = vi.fn(async () => index)
  const result = rewindPrompts(outline, index, change, { prompts })
  expect(result.visible?.prompts.map(row => row.seq)).toEqual([2, 15])
  expect(prompts).toHaveBeenCalledExactlyOnceWith('agent')
  page.resolve('e')
  expect(await jump).toBe(false)
  expect(reveal).toHaveBeenCalledTimes(1)
  expect(await stale).toBeUndefined()
  expect(await result.refreshed).toEqual(result.visible)
  expect(await outline.jump('e', 5, () => true, vi.fn())).toBe(false)
  expect(await outline.jump('e', 15, () => true, vi.fn())).toBe(true)
})

it('clears the old generation, rejecting an index that arrived from before a replacement', async () => {
  const outline = new PromptOutline()
  const result = rewindPrompts(outline, index, { ...change, epoch: 'new', retirements: [] }, { prompts: async () => index })
  expect(result.visible).toBeUndefined()
  expect(await result.refreshed).toBeUndefined()
})
