/** The flat list of rows: what is in it, and what stays the same between two of them. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_DIRECTORY_ORDER } from '@deepseek-ai/dsh-api-workspace-files/order'
import type { WorkspaceDirectoryOrder } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { TreeEntry, TreeEntryMeta } from '../src/client/FileTree.tsx'
import { levelsOf, TreeRowBuilder, withNaming, type EntryRow, type NestFiles, type TreeRow, type TreeRowsInput } from '../src/client/tree-rows.ts'

const directory = (path: string, meta: TreeEntryMeta = {}): TreeEntry => ({ path, name: path.slice(path.lastIndexOf('/') + 1), meta: { kind: 'directory', ...meta } })
const file = (path: string, meta: TreeEntryMeta = {}): TreeEntry => ({ path, name: path.slice(path.lastIndexOf('/') + 1), meta: { kind: 'file', ...meta } })

/** Levels by directory, each given by its entries. */
const levels = (record: Record<string, readonly TreeEntry[]>, order?: WorkspaceDirectoryOrder): TreeRowsInput['levels'] =>
  new Map(Object.entries(record).map(([path, entries]) => [path, { entries, order }]))

function input(over: Partial<TreeRowsInput> & Pick<TreeRowsInput, 'levels'>): TreeRowsInput {
  return { root: '/r', expanded: new Set(), directories: undefined, order: undefined, isCompact: false, ...over }
}

function said(row: TreeRow): string {
  switch (row.type) {
    case 'note': return `(${row.note})`
    case 'naming': return '[name]'
    case 'entry': return row.run.map(entry => entry.name).join(' / ')
  }
}

/** Each row as its depth and its names, or its note. */
function drawn(rows: readonly TreeRow[]): string[] {
  return rows.map(row => `${'  '.repeat(row.depth)}${said(row)}`)
}

it('gives a directory that keeps a row of its own one, in a run of only directories too', () => {
  const run = levels({ '/r': [directory('/r/a', { onlyDirectories: ['b', 'c'] })], '/r/a': [directory('/r/a/b')], '/r/a/b': [directory('/r/a/b/c')] })
  const expanded = new Set(['/r', '/r/a', '/r/a/b'])
  const builder = new TreeRowBuilder()
  expect(drawn(builder.rows(input({ levels: run, expanded, isCompact: true })))).toEqual(['a / b / c'])
  expect(drawn(builder.rows(input({ levels: run, expanded, isCompact: true, apart: new Set(['/r/a/b']) })))).toEqual(['a', '  b', '    c'])
  // Not listed yet, and only known by what the directory above was told.
  const unlisted = levels({ '/r': [directory('/r/a', { onlyDirectories: ['b', 'c'] })] })
  expect(drawn(new TreeRowBuilder().rows(input({ levels: unlisted, isCompact: true, apart: new Set(['/r/a/b']) })))).toEqual(['a'])
})

describe('TreeRowBuilder', () => {
  const tree = levels({
    '/r': [file('/r/b.ts'), directory('/r/src'), file('/r/a.ts'), directory('/r/docs')],
    '/r/src': [file('/r/src/main.ts'), directory('/r/src/lib')],
    '/r/src/lib': [file('/r/src/lib/x.ts')],
    '/r/docs': [],
  })

  it('puts each open directory\'s rows after its own, one step deeper', () => {
    const rows = new TreeRowBuilder().rows(input({ levels: tree, expanded: new Set(['/r', '/r/src', '/r/src/lib', '/r/docs']) }))
    expect(drawn(rows)).toEqual(['docs', '  (empty)', 'src', '  lib', '    x.ts', '  main.ts', 'a.ts', 'b.ts'])
  })

  it('keeps the list while nothing drawn changes, and every row that says the same', () => {
    const builder = new TreeRowBuilder()
    const open = new Set(['/r', '/r/src'])
    const first = builder.rows(input({ levels: tree, expanded: open }))
    expect(builder.rows(input({ levels: tree, expanded: new Set(open) }))).toBe(first)
    // A directory opened out of sight draws nothing.
    expect(builder.rows(input({ levels: tree, expanded: new Set([...open, '/r/gone/x']) }))).toBe(first)
    const opened = builder.rows(input({ levels: tree, expanded: new Set([...open, '/r/docs']) }))
    const kept = opened.filter(row => first.includes(row))
    expect(drawn(kept)).toEqual(['src', '  lib', '  main.ts', 'a.ts', 'b.ts'])
    // Closed again, the rows below come back as they were, the closed one's own aside.
    const closed = builder.rows(input({ levels: tree, expanded: open }))
    expect(drawn(closed)).toEqual(drawn(first))
    expect(closed.slice(1)).toEqual(first.slice(1))
    expect(closed.slice(1).every((row, at) => row === first[at + 1])).toBe(true)
  })

  it('takes in one entry\'s new facts without another row, and a new listing without another order', () => {
    const builder = new TreeRowBuilder()
    const before = builder.rows(input({ levels: tree }))
    const readOnly = file('/r/a.ts', { isReadOnly: true })
    const root = tree.get('/r')?.entries ?? []
    const listed = new Map([...tree, ['/r', { entries: root.map(entry => entry.path === '/r/a.ts' ? readOnly : entry) }]])
    const after = builder.rows(input({ levels: listed }))
    expect(after.map(row => before.includes(row))).toEqual([true, true, false, true])
  })

  it('takes a listing already in the order drawn as it is, and orders it once another order is asked for', () => {
    // No order at all, which shows whether the level was ordered here.
    const shuffled = [file('/r/b'), file('/r/c'), file('/r/a')]
    const listed = levels({ '/r': shuffled }, { ...DEFAULT_DIRECTORY_ORDER })
    const builder = new TreeRowBuilder()
    expect(drawn(builder.rows(input({ levels: listed, order: { ...DEFAULT_DIRECTORY_ORDER } })))).toEqual(['b', 'c', 'a'])
    const again = levels({ '/r': [...shuffled, file('/r/0')] }, DEFAULT_DIRECTORY_ORDER)
    expect(drawn(builder.rows(input({ levels: again })))).toEqual(['b', 'c', 'a', '0'])
    expect(drawn(builder.rows(input({ levels: again, order: { ...DEFAULT_DIRECTORY_ORDER, isReversed: true } })))).toEqual(['c', 'b', 'a', '0'])
  })

  it('orders each level as asked, and again when the times it is ordered by change', () => {
    const builder = new TreeRowBuilder()
    const order = { ...DEFAULT_DIRECTORY_ORDER, by: 'modified' } as const
    const at = (times: Record<string, number>) => levels({ '/r': Object.entries(times).map(([name, modifiedMs]) => file(`/r/${name}`, { modifiedMs })) })
    expect(drawn(builder.rows(input({ levels: at({ a: 1, b: 2 }), order })))).toEqual(['b', 'a'])
    expect(drawn(builder.rows(input({ levels: at({ a: 3, b: 2 }), order })))).toEqual(['a', 'b'])
    expect(drawn(builder.rows(input({ levels: at({ a: 3, b: 2 }), order: { ...order, isReversed: true } })))).toEqual(['b', 'a'])
  })

  it('says that a directory is being read, has failed, or is still coming', () => {
    const directories = { '/r/src': { loading: 'slow' }, '/r/docs': { failure: 'No' }, '/r': { isPartial: true } } as const
    const rows = new TreeRowBuilder().rows(input({ levels: tree, expanded: new Set(['/r/src', '/r/docs']), directories }))
    expect(drawn(rows)).toEqual(['docs', '  (failed)', 'src', '  (loading)', 'a.ts', 'b.ts', '(rest)'])
  })

  it('never opens a link to a directory that contains it', () => {
    const loop = levels({ '/r': [directory('/r/up', { link: { target: '..', isLoop: true } })], '/r/up': [file('/r/up/a')] })
    expect(drawn(new TreeRowBuilder().rows(input({ levels: loop, expanded: new Set(['/r/up']) })))).toEqual(['up'])
  })
})

describe('compact directories', () => {
  const rowsOf = (record: Record<string, readonly TreeEntry[]>, expanded: readonly string[] = [], over: Partial<TreeRowsInput> = {}) =>
    drawn(new TreeRowBuilder().rows(input({ levels: levels(record), expanded: new Set(expanded), isCompact: true, ...over })))

  it('draws a run told by the listing in one row before any of it is listed', () => {
    const root = { '/r': [directory('/r/java', { onlyDirectories: ['com', 'acme'] })] }
    expect(rowsOf(root)).toEqual(['java / com / acme'])
    expect(rowsOf(root, [], { isCompact: false })).toEqual(['java'])
  })

  it('goes by the listings once they are there, and opens with the last of the run', () => {
    const listed = {
      '/r': [directory('/r/java', { onlyDirectories: ['com'] })],
      '/r/java': [directory('/r/java/com', { onlyDirectories: ['acme'] })],
      '/r/java/com': [directory('/r/java/com/acme')],
      '/r/java/com/acme': [file('/r/java/com/acme/A.java')],
    }
    const run = ['/r/java', '/r/java/com', '/r/java/com/acme']
    expect(rowsOf(listed)).toEqual(['java / com / acme'])
    expect(rowsOf(listed, run)).toEqual(['java / com / acme', '  A.java'])
    // A file beside one of them ends the run there.
    const withFile = { ...listed, '/r/java': [...listed['/r/java'], file('/r/java/pom.xml')] }
    expect(rowsOf(withFile, run)).toEqual(['java', '  com / acme', '    A.java', '  pom.xml'])
  })

  it('leaves links, partial listings and hidden siblings out of a run', () => {
    expect(rowsOf({ '/r': [directory('/r/a', { link: { target: 'b' }, onlyDirectories: ['c'] })] })).toEqual(['a'])
    const linked = { '/r': [directory('/r/a')], '/r/a': [directory('/r/a/b', { link: { target: 'x' } })] }
    expect(rowsOf(linked)).toEqual(['a'])
    const single = { '/r': [directory('/r/a')], '/r/a': [directory('/r/a/b')] }
    expect(rowsOf(single, [], { directories: { '/r/a': { isPartial: true } } })).toEqual(['a'])
    expect(rowsOf(single)).toEqual(['a / b'])
  })
})

it('groups flat entries, adding the directories their paths imply', () => {
  const grouped = levelsOf([file('/r/a/b/c.ts'), file('/r/x')], '/r')
  expect([...grouped].map(([key, level]) => [key, level.entries.map(entry => entry.path)])).toEqual([
    ['/r/a/b', ['/r/a/b/c.ts']], ['/r', ['/r/x', '/r/a']], ['/r/a', ['/r/a/b']],
  ])
})

describe('withNaming', () => {
  const tree = levels({ '/r': [directory('/r/src'), file('/r/a.ts')], '/r/src': [directory('/r/src/lib')], '/r/src/lib': [file('/r/src/lib/x.ts')] })
  const rows = new TreeRowBuilder().rows(input({ levels: tree, expanded: new Set(['/r', '/r/src', '/r/src/lib']), isCompact: true }))

  it('takes the place of the entry that gets another name', () => {
    expect(drawn(rows)).toEqual(['src / lib', '  x.ts', 'a.ts'])
    expect(drawn(withNaming(rows, { type: 'rename', key: '/r/src/lib/x.ts' }, '/r'))).toEqual(['src / lib', '  [name]', 'a.ts'])
  })

  it('comes first in the directory something new goes into, joined ones and the root too', () => {
    expect(drawn(withNaming(rows, { type: 'create', level: '/r' }, '/r'))).toEqual(['[name]', 'src / lib', '  x.ts', 'a.ts'])
    expect(drawn(withNaming(rows, { type: 'create', level: '/r/src/lib' }, '/r'))).toEqual(['src / lib', '  [name]', '  x.ts', 'a.ts'])
  })

  it('changes nothing for a place that is not drawn', () => {
    expect(withNaming(rows, { type: 'rename', key: '/r/gone' }, '/r')).toBe(rows)
  })
})

describe('the root\'s own row', () => {
  const tree = levels({ '/r': [directory('/r/src'), file('/r/a.ts')], '/r/src': [file('/r/src/x.ts')] })
  const open = new Set(['/r', '/r/src'])

  it('is first, with everything a step deeper, and alone once it is closed', () => {
    const builder = new TreeRowBuilder()
    const rows = builder.rows(input({ levels: tree, expanded: open, rootName: 'work' }))
    expect(drawn(rows)).toEqual(['work', '  src', '    x.ts', '  a.ts'])
    expect(rows[0]).toMatchObject({ key: '/r', isRoot: true, isExpandable: true, isExpanded: true, place: 1 })
    expect([builder.sizeOf((rows[0] as EntryRow).level), builder.sizeOf('/r')]).toEqual([1, 2])
    expect(builder.rows(input({ levels: tree, expanded: new Set(open), rootName: 'work' }))).toBe(rows)
    const closed = builder.rows(input({ levels: tree, expanded: new Set(['/r/src']), rootName: 'work' }))
    expect(drawn(closed)).toEqual(['work'])
    const again = builder.rows(input({ levels: tree, expanded: open, rootName: 'work' }))
    expect(again.slice(1).every((row, at) => row === rows[at + 1])).toBe(true)
  })

  it('has what a directory that could not be read, or has nothing, says below it', () => {
    const say = (directories: TreeRowsInput['directories']) =>
      drawn(new TreeRowBuilder().rows(input({ levels: levels({ '/r': [] }), expanded: new Set(['/r']), directories, rootName: 'work' })))
    expect(say({ '/r': { failure: 'gone' } })).toEqual(['work', '  (failed)'])
    expect(say({ '/r': { loading: 'slow' } })).toEqual(['work', '  (loading)'])
    expect(say(undefined)).toEqual(['work', '  (empty)'])
  })

  it('stays first when something new is named in it', () => {
    const rows = new TreeRowBuilder().rows(input({ levels: tree, expanded: open, rootName: 'work' }))
    expect(drawn(withNaming(rows, { type: 'create', level: '/r' }, '/r'))).toEqual(['work', '  [name]', '  src', '    x.ts', '  a.ts'])
  })
})

describe('files under others', () => {
  const nest: NestFiles = names => new Map(names.filter(name => name.endsWith('.test.ts')).flatMap((name) => {
    const holder = name.replace('.test.ts', '.ts')
    return names.includes(holder) ? [[name, holder] as const] : []
  }))
  const listed = levels({ '/r': [file('/r/a.test.ts'), file('/r/b.test.ts'), file('/r/a.ts'), directory('/r/c.test.ts')] })

  it('are shown below them once those are open, and stay where they are without one', () => {
    const builder = new TreeRowBuilder()
    const closed = builder.rows(input({ levels: listed, nest }))
    expect(drawn(closed)).toEqual(['c.test.ts', 'a.ts', 'b.test.ts'])
    expect(closed.map(row => row.type === 'entry' && [row.isExpandable, row.isExpanded, row.place])).toEqual([[true, false, 1], [true, false, 2], [false, false, 3]])
    expect([builder.sizeOf('/r'), builder.holderOf('/r/a.test.ts'), builder.holderOf('/r/b.test.ts')]).toEqual([3, '/r/a.ts', undefined])
    const open = builder.rows(input({ levels: listed, nest, openNests: new Set(['/r/a.ts']) }))
    expect(drawn(open)).toEqual(['c.test.ts', 'a.ts', '  a.test.ts', 'b.test.ts'])
    // What did not change is the same row.
    expect(open.at(-1)).toBe(closed.at(-1))
    expect(drawn(builder.rows(input({ levels: listed })))).toEqual(['c.test.ts', 'a.test.ts', 'a.ts', 'b.test.ts'])
  })
})

describe('a tree that tells what of it changed', () => {
  const all = { has: () => true }
  const basis = {}
  const records = { '/r': [directory('/r/a'), directory('/r/b')], '/r/a': [file('/r/a/1')], '/r/b': [file('/r/b/1')] }

  it('has only the rows of what changed made anew, and all once another directory opens', () => {
    const builder = new TreeRowBuilder()
    const of = new Map([['/r', 1], ['/r/a', 1], ['/r/b', 1]])
    const first = builder.rows(input({ levels: levels(records), expanded: all, versions: { basis, of } }))
    expect(drawn(first)).toEqual(['a', '  1', 'b', '  1'])
    // What is said to be as before is not looked at, so a change that nobody told of does not show.
    const grown = levels({ ...records, '/r/a': [file('/r/a/1'), file('/r/a/2')], '/r/b': [file('/r/b/1'), file('/r/b/2')] })
    const told = new Map([['/r', 2], ['/r/a', 1], ['/r/b', 2]])
    expect(drawn(builder.rows(input({ levels: grown, expanded: all, versions: { basis, of: told } })))).toEqual(['a', '  1', 'b', '  1', '  2'])
    const withoutB = { has: (path: string) => path !== '/r/b' }
    expect(drawn(builder.rows(input({ levels: grown, expanded: withoutB, versions: { basis, of: told } })))).toEqual(['a', '  1', '  2', 'b'])
  })

  it('says nothing of an empty directory whose state tells so for all', () => {
    const rows = new TreeRowBuilder().rows(input({
      levels: levels({ '/r': [directory('/r/a')], '/r/a': [] }), expanded: all, otherDirectories: { omitted: 'unmatched' },
    }))
    expect(drawn(rows)).toEqual(['a'])
  })
})
