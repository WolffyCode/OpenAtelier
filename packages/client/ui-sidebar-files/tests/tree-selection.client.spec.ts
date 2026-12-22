/** Selecting rows and what the keys do with them. */
import { describe, expect, it } from 'vitest'
import type { TreeEntryKind } from '../src/client/FileTree.tsx'
import { treeKeyAction, typedRange, TypedName, type TreeKeyContext, type TreeKeyEvent } from '../src/client/tree-keys.ts'
import type { EntryRow, TreeRow } from '../src/client/tree-rows.ts'
import {
  commandRows, NO_SELECTION, pickAll, pickAlso, pickFocusOnly, pickOnly, pickThrough, type TreeSelection,
} from '../src/client/tree-selection.ts'

function row(key: string, kind: TreeEntryKind = 'file', isExpanded = false): EntryRow {
  const depth = key.split('/').length - 1
  const entry = { path: key, name: key.slice(key.lastIndexOf('/') + 1), meta: { kind } }
  return { type: 'entry', key, depth, entry, kind, level: depth === 0 ? '' : key.slice(0, key.lastIndexOf('/')), run: [entry], isExpandable: kind === 'directory', isExpanded, place: 1 }
}

const NOTE: TreeRow = { type: 'note', key: 'docs\0empty', depth: 1, note: 'empty' }
const ROWS: readonly TreeRow[] = [
  row('docs', 'directory', true), NOTE,
  row('src', 'directory', true), row('src/lib', 'directory'), row('src/a.ts'), row('src/b.ts'),
  row('readme.md'), row('zoo.ts'),
]

const NO_MODIFIERS = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }

/** What a key does while the keyboard is on a row. */
function press(key: string, selection: TreeSelection, modifiers: Partial<TreeKeyEvent> = {}, over: Partial<TreeKeyContext> = {}) {
  const context: TreeKeyContext = { rows: ROWS, selection, pageRows: 3, isApple: true, canRename: false, ...over }
  return treeKeyAction({ ...NO_MODIFIERS, ...modifiers, key }, context)
}

/** Where a key takes the keyboard, and what is selected then. */
function moved(
  key: string, from: string, modifiers: Partial<TreeKeyEvent> = {},
): readonly [string | undefined, readonly string[]] | undefined {
  const action = press(key, pickOnly(from), modifiers)
  return action?.type === 'select' ? [action.selection.focus, action.selection.picked] : undefined
}

describe('the selection', () => {
  it('takes one row, adds and drops others, and reaches from the first to another', () => {
    const one = pickOnly('src')
    const two = pickAlso(one, 'readme.md', ROWS)
    expect(two).toEqual({ picked: ['src', 'readme.md'], focus: 'readme.md', anchor: 'readme.md' })
    expect(pickAlso(two, 'src', ROWS).picked).toEqual(['readme.md'])
    const range = pickThrough(pickOnly('src/a.ts'), 'readme.md', ROWS)
    expect(range).toEqual({ picked: ['src/a.ts', 'src/b.ts', 'readme.md'], focus: 'readme.md', anchor: 'src/a.ts' })
    // The other way round, over a note, from where the range began.
    expect(pickThrough(range, 'docs', ROWS).picked).toEqual(['docs', 'src', 'src/lib', 'src/a.ts'])
    expect(pickThrough(NO_SELECTION, 'src', ROWS)).toEqual(pickOnly('src'))
    expect(pickThrough(pickOnly('gone'), 'src', ROWS)).toEqual(pickOnly('src'))
  })

  it('takes the level first and then everything', () => {
    const level = pickAll(pickOnly('src/a.ts'), ROWS)
    expect(level.picked).toEqual(['src/lib', 'src/a.ts', 'src/b.ts'])
    expect(pickAll(level, ROWS).picked).toEqual(['docs', 'src', 'src/lib', 'src/a.ts', 'src/b.ts', 'readme.md', 'zoo.ts'])
  })

  it('lets go of all but the row the keyboard is on', () => {
    expect(pickFocusOnly({ picked: ['src', 'docs'], focus: 'docs' })).toEqual(pickOnly('docs'))
    expect(pickFocusOnly({ picked: ['src', 'docs'] })).toBe(NO_SELECTION)
    const one = pickOnly('src')
    expect(pickFocusOnly(one)).toBe(one)
  })

  it('gives a command the selection its row is in, without what a selected directory already holds', () => {
    const selection = { picked: ['src/a.ts', 'src', 'zoo.ts'], focus: 'zoo.ts' }
    const keys = (key?: string) => commandRows(selection, key, ROWS).map(each => each.key)
    expect(keys('zoo.ts')).toEqual(['src', 'zoo.ts'])
    expect(keys()).toEqual(['src', 'zoo.ts'])
    expect(keys('readme.md')).toEqual(['readme.md'])
    expect(keys('gone')).toEqual([])
  })
})

describe('the root\'s row', () => {
  const below = (each: TreeRow): TreeRow => ({ ...each, depth: each.depth + 1 })
  const root: EntryRow = { ...row('', 'directory', true), level: '\0root', isRoot: true }
  const rows: readonly TreeRow[] = [root, ...ROWS.map(below)]
  const everything = ['docs', 'src', 'src/lib', 'src/a.ts', 'src/b.ts', 'readme.md', 'zoo.ts']

  it('is selected alone, and is no part of a range or of everything', () => {
    expect(pickAlso(pickOnly('src'), '', rows)).toEqual(pickOnly(''))
    expect(pickAlso(pickOnly(''), 'src', rows).picked).toEqual(['src'])
    expect(pickThrough(pickOnly('src'), '', rows)).toEqual({ picked: ['docs', 'src'], focus: '', anchor: 'src' })
    expect(pickThrough(pickOnly(''), 'src', rows).picked).toEqual(['docs', 'src'])
    const level = pickAll(pickOnly(''), rows)
    expect(level).toMatchObject({ picked: ['docs', 'src', 'readme.md', 'zoo.ts'], focus: '' })
    expect(pickAll(level, rows).picked).toEqual(everything)
    expect(pickAll(pickOnly('src/a.ts'), rows).picked).toEqual(['src/lib', 'src/a.ts', 'src/b.ts'])
  })

  it('is nothing a command is for, and gets no other name', () => {
    expect(commandRows(pickOnly(''), undefined, rows)).toEqual([])
    expect(commandRows(pickOnly('src'), '', rows)).toEqual([])
    expect(press('Enter', pickOnly(''), {}, { rows, canRename: true })).toBeUndefined()
  })

  it('is walked to and opened like any other', () => {
    const goes = (key: string, from: string) => press(key, pickOnly(from), {}, { rows })
    for (const [key, from] of [['Home', 'zoo.ts'], ['ArrowUp', 'docs'], ['ArrowLeft', 'zoo.ts']] as const)
      expect(goes(key, from)).toMatchObject({ type: 'select', selection: { focus: '', picked: [''] } })
    expect(goes('ArrowDown', '')).toMatchObject({ selection: { focus: 'docs' } })
    expect(goes('ArrowRight', '')).toMatchObject({ selection: { focus: 'docs' } })
    for (const key of ['ArrowLeft', ' ']) expect(goes(key, '')).toMatchObject({ type: 'toggle', row: { key: '' } })
  })
})

describe('the keys', () => {
  it('walk over the rows and past the notes, and stop at both ends', () => {
    expect(moved('ArrowDown', 'docs')).toEqual(['src', ['src']])
    expect(moved('ArrowUp', 'src')).toEqual(['docs', ['docs']])
    expect(moved('ArrowUp', 'docs')).toBeUndefined()
    expect(moved('ArrowDown', 'zoo.ts')).toBeUndefined()
    expect(moved('Home', 'zoo.ts')).toEqual(['docs', ['docs']])
    expect(moved('End', 'docs')).toEqual(['zoo.ts', ['zoo.ts']])
    expect(moved('PageDown', 'docs')).toEqual(['src/lib', ['src/lib']])
    expect(moved('PageUp', 'src')).toEqual(['docs', ['docs']])
    expect(moved('ArrowDown', 'src/a.ts', { shiftKey: true })).toEqual(['src/b.ts', ['src/a.ts', 'src/b.ts']])
  })

  it('open and close directories, and go into and out of them', () => {
    expect(press('ArrowRight', pickOnly('src/lib'))).toMatchObject({ type: 'toggle', row: { key: 'src/lib' } })
    expect(moved('ArrowRight', 'src')?.[0]).toBe('src/lib')
    // An open directory with nothing in it has nowhere to go.
    expect(press('ArrowRight', pickOnly('docs'))).toBeUndefined()
    expect(press('ArrowRight', pickOnly('zoo.ts'))).toBeUndefined()
    expect(press('ArrowLeft', pickOnly('src'))).toMatchObject({ type: 'toggle', row: { key: 'src' } })
    expect(moved('ArrowLeft', 'src/b.ts')?.[0]).toBe('src')
    expect(moved('ArrowLeft', 'zoo.ts')).toBeUndefined()
    expect(press(' ', pickOnly('src'))).toMatchObject({ type: 'toggle' })
    expect(press('ArrowLeft', pickOnly('zoo.ts'), { metaKey: true })).toEqual({ type: 'collapse-all' })
  })

  it('open files, staying in the tree with Space, all the selected ones at once', () => {
    expect(press(' ', pickOnly('zoo.ts'))).toMatchObject({ type: 'open', how: 'keep', rows: [{ key: 'zoo.ts' }] })
    const several = { picked: ['src/a.ts', 'src', 'zoo.ts'], focus: 'zoo.ts' }
    expect(press('ArrowDown', several, { metaKey: true })).toMatchObject({ type: 'open', how: 'open', rows: [{ key: 'src/a.ts' }, { key: 'zoo.ts' }] })
    expect(press('Enter', pickOnly('zoo.ts'), { shiftKey: true })).toMatchObject({ type: 'open', how: 'beside' })
    // Enter alone presses the row as a click does.
    expect(press('Enter', pickOnly('zoo.ts'))).toBeUndefined()
    // Where entries can get another name, it asks for one.
    expect(press('Enter', pickOnly('src'), {}, { canRename: true })).toMatchObject({ type: 'rename', row: { key: 'src' } })
    expect(press('ArrowDown', pickOnly('src'), { metaKey: true })).toBeUndefined()
  })

  it('select all with the platform\'s own command key, and leave other combinations to others', () => {
    expect(press('a', pickOnly('zoo.ts'), { metaKey: true })).toMatchObject({ type: 'select', selection: { focus: 'zoo.ts' } })
    expect(press('a', pickOnly('zoo.ts'), { ctrlKey: true })).toBeUndefined()
    expect(press('a', pickOnly('zoo.ts'), { ctrlKey: true }, { isApple: false })).toMatchObject({ type: 'select' })
    expect(press('ArrowDown', pickOnly('docs'), { altKey: true })).toBeUndefined()
    expect(press('c', pickOnly('docs'), { metaKey: true })).toBeUndefined()
  })

  it('let go of a selection of several with Escape, and leave Escape alone otherwise', () => {
    expect(press('Escape', { picked: ['src', 'docs'], focus: 'docs' })).toEqual({ type: 'select', selection: pickOnly('docs') })
    expect(press('Escape', pickOnly('docs'))).toBeUndefined()
  })

  it('do nothing on rows while the keyboard is on none', () => {
    expect(press('ArrowRight', NO_SELECTION)).toBeUndefined()
    expect(press(' ', NO_SELECTION)).toBeUndefined()
    expect(press('ArrowDown', NO_SELECTION)).toMatchObject({ type: 'select', selection: { focus: 'docs' } })
  })
})

describe('typing a name', () => {
  it('goes to the next row it begins, round the end, and on with more letters', () => {
    const typed = new TypedName()
    const type = (letter: string, now: number, focus?: string) => typed.type(letter, now, ROWS, focus).row?.key
    expect(type('s', 0, 'docs')).toBe('src')
    expect(type('r', 100, 'src')).toBe('src')
    expect(type('x', 200, 'src')).toBeUndefined()
    // After a rest the letters begin anew.
    expect(typed.isTyping(1300)).toBe(true)
    expect(typed.isTyping(1400)).toBe(false)
    expect(type('d', 5000, 'zoo.ts')).toBe('docs')
    expect(type('D', 9000, undefined)).toBe('docs')
  })

  it('goes to a name that has the letters when none begins with them, by its pinyin too, and counts them all', () => {
    const rows = [row('my-app.ts'), row('app.ts'), row('登录流程.md'), row('读我.md')]
    const type = (letters: string) => {
      const typed = new TypedName()
      const found = Array.from(letters).map((letter, at) => typed.type(letter, at, rows, undefined)).at(-1)
      return [found?.row?.key, found?.count]
    }
    expect(type('app')).toEqual(['app.ts', 2])
    expect(type('y-a')).toEqual(['my-app.ts', 1])
    expect(type('dl')).toEqual(['登录流程.md', 1])
    expect(type('q')).toEqual([undefined, 0])
    expect(typedRange('我的登录流程', 'dl')).toEqual([2, 4])
  })
})
