/** Chinese read by the first letters of its pinyin. */
import { describe, expect, it, vi } from 'vitest'
import * as pinyin from 'pinyin-pro'
import { pinyinInitialsRange } from '../src/pinyin.ts'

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

it('looks each character up once, however many texts hold it', () => {
  const lookedUp = vi.mocked(pinyin.polyphonic)
  pinyinInitialsRange('测试', 'cs')
  lookedUp.mockClear()
  pinyinInitialsRange('试一试测试', 'cs')
  expect(lookedUp).toHaveBeenCalledExactlyOnceWith('一', expect.anything())
})
