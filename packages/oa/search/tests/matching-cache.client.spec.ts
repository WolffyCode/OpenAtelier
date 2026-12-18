/** The pinyin first letters the search panel works out are kept for the texts used last only (审查 6.1). */
import { expect, it, vi } from 'vitest'
import * as pinyin from 'pinyin-pro'
import { MAX_CACHED_INITIALS, pinyinInitialsRange } from '../src/client/matching.ts'

vi.mock('pinyin-pro', async (load) => {
  const actual = await load<typeof import('pinyin-pro')>()
  return { ...actual, polyphonic: vi.fn(actual.polyphonic) }
})

it('works a text out once while it is among the ones used last, and again once more texts pushed it out', () => {
  const worked = vi.mocked(pinyin.polyphonic)
  const textOf = (index: number) => `测试${String(index)}`
  pinyinInitialsRange(textOf(0), 'cs')
  pinyinInitialsRange(textOf(1), 'cs')
  for (let index = 2; index < MAX_CACHED_INITIALS; index += 1) pinyinInitialsRange(textOf(index), 'cs')
  // Used again just now, the first stays; the second, untouched since, goes when one more comes.
  pinyinInitialsRange(textOf(0), 'cs')
  pinyinInitialsRange(textOf(MAX_CACHED_INITIALS), 'cs')
  worked.mockClear()
  pinyinInitialsRange(textOf(0), 'cs')
  expect(worked).not.toHaveBeenCalled()
  pinyinInitialsRange(textOf(1), 'cs')
  expect(worked).toHaveBeenCalledOnce()
})
