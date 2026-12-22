/** Search results synthesized into a tree that grows, and in-name highlights. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_DIRECTORY_ORDER as order } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceFileSearchMatch } from '@deepseek-ai/dsh-api-workspace-files/types'
import { FoundTree, matchRanges, type FoundShape } from '../src/client/search-tree.ts'

const ROOT = '/work/app'

/** Each level's names, directories with a `/` behind. */
type Names = Record<string, readonly string[]>

const namesOf = ({ levels }: FoundShape): Names => Object.fromEntries([...levels].map(([path, { entries }]) => (
  [path, entries.map(({ name, meta }) => meta?.kind === 'directory' ? `${name}/` : name)]
)))
const file = (path: string): WorkspaceFileSearchMatch => ({ path, type: 'file' })
function treeOf(...matches: readonly WorkspaceFileSearchMatch[]): FoundTree {
  const found = new FoundTree(ROOT, order)
  found.add(matches)
  return found
}

describe('FoundTree', () => {
  it('synthesizes every ancestor level, in the order of the tree and keyed as its rows are', () => {
    const shape = treeOf(file('src/search/index.ts'), file('src/search.ts'), file('notes/search.txt')).shape()
    expect(namesOf(shape)).toEqual({
      [ROOT]: ['notes/', 'src/'],
      [`${ROOT}/src`]: ['search/', 'search.ts'],
      [`${ROOT}/src/search`]: ['index.ts'],
      [`${ROOT}/notes`]: ['search.txt'],
    })
    expect(shape.levels.get(`${ROOT}/notes`)).toEqual({
      entries: [{ path: `${ROOT}/notes/search.txt`, name: 'search.txt', meta: { kind: 'file' } }], order,
    })
    expect(new FoundTree('', order).shape().levels.has('')).toBe(true)
  })

  it('gives a matched directory without matched descendants an empty level', () => {
    expect(namesOf(treeOf({ path: 'lib/search', type: 'directory' }, { path: 'odd', type: 'other' }).shape())).toEqual({
      [ROOT]: ['lib/', 'odd'], [`${ROOT}/lib`]: ['search/'], [`${ROOT}/lib/search`]: [],
    })
  })

  it('lists each child once, and as a directory once any result passes through it', () => {
    const directory: WorkspaceFileSearchMatch = { path: 'search', type: 'directory' }
    expect(namesOf(treeOf(directory, file('search/a.ts'), file('search/a.ts')).shape())).toEqual({ [ROOT]: ['search/'], [`${ROOT}/search`]: ['a.ts'] })
    const found = treeOf(file('a'), file('x'))
    expect(namesOf(found.shape())[ROOT]).toEqual(['a', 'x'])
    found.add([file('x/z')])
    expect(namesOf(found.shape())[ROOT]).toEqual(['x/', 'a'])
    expect(namesOf(treeOf(file('x/z'), file('x')).shape())[ROOT]).toEqual(['x/'])
  })

  it('is the same in the end whatever came first', () => {
    const paths = ['b/2.ts', 'a10.ts', 'a9.ts', 'b/10.ts', 'c', 'b/1/x.ts']
    const forth = new FoundTree(ROOT, order)
    for (const path of paths) {
      forth.add([file(path)])
      forth.shape()
    }
    const whole = namesOf(forth.shape())
    expect(whole).toEqual(namesOf(treeOf(...paths.toReversed().map(file)).shape()))
    expect(whole[ROOT]).toEqual(['b/', 'a9.ts', 'a10.ts', 'c'])
  })

  it('tells which directories have changed, and keeps the levels of the others', () => {
    const found = treeOf(file('a/1.ts'), file('b/deep/1.ts'))
    const before = found.shape()
    found.add([file('b/deep/2.ts'), file('c/1.ts')])
    const now = found.shape()
    expect(new Set(now.changed)).toEqual(new Set([ROOT, `${ROOT}/b/deep`, `${ROOT}/c`]))
    expect(now.levels.get(`${ROOT}/a`)).toBe(before.levels.get(`${ROOT}/a`))
    expect(before.levels.get(`${ROOT}/b/deep`)?.entries).toHaveLength(1)
    const hasNewVersion = (path: string): boolean => now.versions.get(path) !== before.versions.get(path)
    expect([ROOT, `${ROOT}/a`, `${ROOT}/b`, `${ROOT}/b/deep`].map(hasNewVersion)).toEqual([true, false, true, true])
    expect(now.entries().map(({ path }) => path)).toEqual([`${ROOT}/a/1.ts`, `${ROOT}/b/deep/1.ts`, `${ROOT}/b/deep/2.ts`, `${ROOT}/c/1.ts`])
  })

  it('goes over to other results by what is different, and is then as if it had held no others', () => {
    const before = ['a/1.ts', 'a/2.ts', 'b/deep/1.ts', 'c.ts', 'd'].map(file)
    const directories: WorkspaceFileSearchMatch[] = [{ path: 'b', type: 'directory' }, { path: 'e', type: 'directory' }]
    const after = [file('a/2.ts'), file('d/x.ts'), file('new/1.ts'), { path: 'c.ts', type: 'directory' as const }, directories[0]!]
    const found = treeOf(...before, ...directories)
    found.shape()
    const differenceTo = (matches: readonly WorkspaceFileSearchMatch[]) => {
      const difference = found.difference()
      for (const match of matches) difference.take([match])
      return { added: difference.added, removed: difference.removed() }
    }
    const { added, removed } = differenceTo(after)
    expect(added.map(({ path }) => path)).toEqual(['d/x.ts', 'new/1.ts', 'c.ts'])
    expect(removed).toEqual(['a/1.ts', 'b/deep/1.ts', 'c.ts', 'd', 'e'])
    found.remove(removed)
    found.add(added)
    const [shape, alone] = [found.shape(), treeOf(...after).shape()]
    expect(namesOf(shape)).toEqual(namesOf(alone))
    expect(new Set(shape.versions.keys())).toEqual(new Set(alone.versions.keys()))
    expect([shape.count, shape.entries().length]).toEqual([after.length, after.length])
    expect(differenceTo(after)).toEqual({ added: [], removed: [] })
  })

  it('keeps a directory that is no longer found while something in it is', () => {
    const found = treeOf({ path: 'app', type: 'directory' }, file('app/app.ts'))
    found.remove(['app'])
    expect(namesOf(found.shape())).toEqual({ [ROOT]: ['app/'], [`${ROOT}/app`]: ['app.ts'] })
    expect(found.shape().marks.has(`${ROOT}/app`)).toBe(false)
    found.remove(['app/app.ts'])
    expect(namesOf(found.shape())).toEqual({ [ROOT]: [] })
  })

  it('says where the name of an entry matched, and which entries are only the way to one', () => {
    const { marks } = treeOf({ path: 'src/app.ts', type: 'file', ranges: [[0, 3]] }).shape()
    expect([marks.get(`${ROOT}/src/app.ts`), marks.has(`${ROOT}/src`)]).toEqual([[[0, 3]], false])
  })
})

describe('matchRanges', () => {
  it('finds every non-overlapping occurrence regardless of case', () => {
    expect(matchRanges('Search-search.SEARCH', 'search')).toEqual([[0, 6], [7, 13], [14, 20]])
    expect(matchRanges('aaaa', 'aa')).toEqual([[0, 2], [2, 4]])
  })

  it('treats the query literally', () => {
    expect(matchRanges('a.b(c)*', '.b(c)*')).toEqual([[1, 7]])
    expect(matchRanges('axb', '.')).toEqual([])
  })

  it('has no ranges for an empty query or a miss', () => {
    expect(matchRanges('name', '')).toEqual([])
    expect(matchRanges('name', 'src/name')).toEqual([])
  })

  it('indexes the name as given around non-ASCII text', () => {
    expect(matchRanges('Größe.TXT', 'größe')).toEqual([[0, 5]])
    expect(matchRanges('报告-搜索.md', '搜索')).toEqual([[3, 5]])
  })
})
