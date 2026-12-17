/** How the search panel matches (E4, S12 三): names, pinyin first letters with every reading, order and highlights. */
import { describe, expect, it } from 'vitest'
import { matchedRanges, matchItems, pinyinInitialsRange } from '../src/client/matching.ts'

const item = (id: string, title: string, subtitle?: string) => ({ id, keys: subtitle === undefined ? { title } : { title, subtitle } })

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

describe('matching a tab', () => {
  const items = [item('a', '修登录被踢出', 'acme-api'), item('b', 'Deploy notes', 'web-app'), item('c', '整理发版说明'), item('d', '发版清单')]

  it('keeps every candidate in its order while nothing is typed', () => {
    expect(matchItems(items, '  ').map(row => row.item.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('ranks pinyin first letters on the same tiers as the text, and says where each matched', () => {
    const rows = matchItems(items, 'fb')
    expect(rows.map(row => row.item.id)).toEqual(['d', 'c'])
    expect(rows.map(row => row.title)).toEqual([[{ start: 0, end: 2 }], [{ start: 2, end: 4 }]])
    // 登录 runs along "dl"; Deploy only holds d…l scattered, so it comes after.
    expect(matchItems(items, 'dl').map(row => row.item.id)).toEqual(['a', 'b'])
    expect(matchItems(items, 'deploy').map(row => row.item.id)).toEqual(['b'])
    expect(matchItems(items, '发版').map(row => row.item.id)).toEqual(['d', 'c'])
    expect(matchItems(items, 'web').map(row => [row.item.id, row.subtitle])).toEqual([['b', [{ start: 0, end: 3 }]]])
  })

  it('needs every word, each directly or by its first letters', () => {
    expect(matchItems(items, 'dl acme').map(row => row.item.id)).toEqual(['a'])
    expect(matchItems(items, 'dl zzz')).toEqual([])
  })
})

it('paints a substring, else pinyin first letters, else the letters in order', () => {
  expect(matchedRanges('Deploy notes', 'NOT')).toEqual([{ start: 7, end: 10 }])
  expect(matchedRanges('修登录被踢出', 'dl')).toEqual([{ start: 1, end: 3 }])
  expect(matchedRanges('compact', 'cpt')).toEqual([{ start: 0, end: 1 }, { start: 3, end: 4 }, { start: 6, end: 7 }])
  // A subtitle matches only as a substring or by pinyin, so scattered letters are not painted there.
  expect(matchedRanges('Chat', 'ctr', 'substring')).toEqual([])
  expect(matchedRanges('acme-api', 'API', 'substring')).toEqual([{ start: 5, end: 8 }])
})
