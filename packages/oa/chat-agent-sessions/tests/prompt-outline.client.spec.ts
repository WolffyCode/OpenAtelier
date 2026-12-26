import { expect, it, vi } from 'vitest'
import { PromptOutline, type PromptIndex } from '../src/client/history/prompt-outline.ts'

function index(epoch: string): PromptIndex {
  return { epoch, prompts: Array.from({ length: 140 }, (_, seq) => ({ seq, preview: 'Same', timestamp: String(seq) })) }
}

it('keeps the latest complete index and ignores replies from before rewind', async () => {
  const outline = new PromptOutline()
  const old = Promise.withResolvers<PromptIndex>()
  const first = outline.refresh('old', () => old.promise)
  expect(await outline.refresh('new', () => Promise.resolve(index('new')))).toEqual(index('new'))
  old.resolve(index('old'))
  expect(await first).toBeUndefined()
  expect(await outline.refresh('new', () => Promise.resolve(index('old')))).toBeUndefined()
  expect(await outline.jump('old', 1, () => true, vi.fn())).toBe(false)
})

it('jumps to the exact occurrence and ignores a page superseded by a later click', async () => {
  const outline = new PromptOutline()
  await outline.refresh('e', () => Promise.resolve(index('e')))
  const page = Promise.withResolvers<string>()
  const load = vi.fn(() => page.promise)
  const reveal = vi.fn((seq: number) => seq === 139)
  const early = outline.jump('e', 2, reveal, load)
  expect(load).toHaveBeenCalledWith({ epoch: 'e', seq: 23 }, 40)
  expect(await outline.jump('e', 139, reveal, load)).toBe(true)
  page.resolve('e')
  expect(await early).toBe(false)
  expect(load).toHaveBeenCalledTimes(1)
  expect(reveal.mock.calls).toEqual([[2], [139]])
})

it('reveals only after a matching page, and releases a pending jump on close', async () => {
  const outline = new PromptOutline()
  await outline.refresh('e', () => Promise.resolve(index('e')))
  const reveal = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValue(false)
  expect(await outline.jump('e', 0, reveal, () => Promise.resolve('e'))).toBe(true)
  expect(await outline.jump('e', 1, reveal, () => Promise.resolve('other'))).toBe(false)
  const last = outline.jump('e', 2, reveal, () => Promise.resolve('e'))
  outline.clear()
  expect(await last).toBe(false)
  expect(reveal.mock.calls).toEqual([[0], [0], [1], [2]])
})
