/** Finding files by name: pieces, folders on the way, Chinese by its first letters, and humps when loose. */
import { describe, expect, it } from 'vitest'
import { FileNameQuery, lettersOf, lowered, type FileNameMatching, type FileNameRanges } from '../src/file-names.ts'

const matchOf = (query: FileNameQuery, path: string): { readonly score: number; readonly ranges: FileNameRanges } | undefined => {
  const nameAt = path.lastIndexOf('/') + 1
  const name = path.slice(nameAt)
  const lower = lowered(name)
  const inFolder = query.inFolder(lowered(path.slice(0, Math.max(0, nameAt - 1))))
  const score = inFolder.score(name, lower)
  return score === undefined ? undefined : { score, ranges: inFolder.ranges(name, lower) }
}
const marked = (query: string, path: string, matching: FileNameMatching = 'loose'): string | undefined => {
  const match = matchOf(new FileNameQuery(query, matching), path)
  if (match === undefined) return undefined
  const name = path.slice(path.lastIndexOf('/') + 1)
  return match.ranges.toReversed().reduce((text, [start, end]) => `${text.slice(0, start)}[${text.slice(start, end)}]${text.slice(end)}`, name)
}
const best = (query: string, paths: readonly string[], matching: FileNameMatching = 'loose'): readonly string[] => {
  const names = new FileNameQuery(query, matching)
  return paths.map(path => ({ path, match: matchOf(names, path) })).filter(each => each.match !== undefined)
    .sort((first, second) => (second.match?.score ?? 0) - (first.match?.score ?? 0)).map(each => each.path)
}

describe('one piece', () => {
  it('is found anywhere in the name, whatever its case', () => {
    expect(marked('PICK', 'src/file-picker.ts')).toBe('file-[pick]er.ts')
    expect(marked('nothing', 'src/file-picker.ts')).toBeUndefined()
  })

  it('is not found in the folders alone', () => {
    expect(marked('src', 'src/file-picker.ts')).toBeUndefined()
  })

  it('comes first at the start of the name, then at the start of a word, then inside one', () => {
    expect(best('app', ['src/wrapper.ts', 'src/my-app.ts', 'src/app.ts'])).toEqual(['src/app.ts', 'src/my-app.ts', 'src/wrapper.ts'])
  })

  it('is found by the first letters of Chinese, from two letters on', () => {
    expect(marked('dllc', '文档/登录流程.md')).toBe('[登录流程].md')
    expect(marked('d', '文档/登录流程.txt')).toBeUndefined()
  })

  it('that has a slash is found along the way, and marks what of it is in the name', () => {
    expect(marked('src/app', 'web/src/app.ts')).toBe('[app].ts')
    expect(marked('web/src', 'web/src/app.ts')).toBeUndefined()
  })
})

describe('humps', () => {
  it('find a name by the beginnings of its words', () => {
    expect(marked('fpm', 'FilePickerMenu.tsx')).toBe('[F]ile[P]icker[M]enu.tsx')
    expect(marked('fipi', 'file-picker-menu.ts')).toBe('[fi]le-[pi]cker-menu.ts')
  })

  it('do not find letters that only come in order', () => {
    expect(marked('watch', 'raw-chat.ts')).toBeUndefined()
  })

  it('come after runs, and are left out when only runs are asked for', () => {
    expect(best('fpm', ['FilePickerMenu.tsx', 'x-fpm.ts'])).toEqual(['x-fpm.ts', 'FilePickerMenu.tsx'])
    expect(marked('fpm', 'FilePickerMenu.tsx', 'words')).toBeUndefined()
  })

  it('give up on a name that would take forever', () => {
    expect(marked(`${'a'.repeat(30)}b`, `${'a-'.repeat(60)}c`)).toBeUndefined()
  })
})

describe('several pieces', () => {
  it('must all be found, one of them in the name', () => {
    expect(marked('app test', 'src/app.test.ts')).toBe('[app].[test].ts')
    expect(marked('src app', 'src/app.ts')).toBe('[app].ts')
    expect(marked('app missing', 'src/app.ts')).toBeUndefined()
  })
})

it('passes over a name without reading it only when it does not match', () => {
  const names = ['FilePickerMenu.tsx', '登录流程.md', '重命名 v2.ts', 'İstanbul-9.ts', 'a_b.c', '𠮷野家.txt', 'ÉCLAIR.md', 'x']
  const queries = ['f', 'fpm', 'dllc', 'cmm', 'zmm', '登录', 'v2', '9', 'é', 'İ', '𠮷', 'a_b', 'menu src', 'src/a', 'zz', 'src']
  for (const query of queries) {
    const asked = new FileNameQuery(query, 'loose')
    const missed = names.filter(name => matchOf(asked, `src/${name}`) !== undefined && !asked.mayFind(lettersOf(lowered(name))))
    expect(missed, query).toEqual([])
  }
  expect(new FileNameQuery('fpm', 'loose').mayFind(lettersOf('file-picker.ts'))).toBe(false)
  expect(new FileNameQuery('dl', 'loose').mayFind(lettersOf('画布.ts'))).toBe(false)
})

it('keeps every mark in its place where lower case is longer', () => {
  expect(marked('b', 'İb.ts')).toBe('İ[b].ts')
})

describe('a query that goes on with another', () => {
  const continues = (text: string, before: string): boolean => new FileNameQuery(text, 'loose').continues(new FileNameQuery(before, 'loose'))

  it('finds only what that one found', () => {
    expect(continues('menu', 'men')).toBe(true)
    expect(continues('src menu', 'src men')).toBe(true)
  })

  it.each([
    ['me', 'm', 'a letter alone is not looked for by its spelling'],
    ['app me', 'app', 'the name may hold the new piece alone'],
    ['src/a', 'src', 'a slash changes what counts as the name'],
    ['bmenu', 'menu', 'it does not begin the same'],
  ])('finds others for %s after %s: %s', (text, before) => {
    expect(continues(text, before)).toBe(false)
  })
})
