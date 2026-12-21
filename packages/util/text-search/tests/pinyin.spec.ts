/** Chinese read by the first letters of its pinyin, which are kept for the texts used last only. */
import { describe, expect, it, vi } from 'vitest'
import * as pinyin from 'pinyin-pro'
import { MAX_CACHED_INITIALS, pinyinInitialsRange } from '../src/pinyin.ts'

vi.mock('pinyin-pro', async (load) => {
  const actual = await load<typeof import('pinyin-pro')>()
  return { ...actual, polyphonic: vi.fn(actual.polyphonic) }
})

describe('pinyin first letters', () => {
  it('finds a run of characters read with the typed first letters, every reading of a polyphone counted', () => {
    expect(pinyinInitialsRange('修登录被踢出', 'dl')).toEqual({ start: 1, end: 3 })
    expect(pinyinInitialsRange('重命名会话', 'cmm')).toEqual({ start: 0, end: 3 })
    expect(pinyinInitialsRange('重命名会话', 'zmm')).toEqual({ start: 0, end: 3 })
    expect(pinyinInitialsRange('银行卡', 'yh')).toEqual({ start: 0, end: 2 })
    expect(pinyinInitialsRange('画布 2', 'hb')).toEqual({ start: 0, end: 2 })
  })

  it('needs Chinese in the run and letters only in the query', () => {
    expect(pinyinInitialsRange('deploy log', 'dl')).toBeUndefined()
    expect(pinyinInitialsRange('登录', 'd l')).toBeUndefined()
    expect(pinyinInitialsRange('登录', 'xy')).toBeUndefined()
  })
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
