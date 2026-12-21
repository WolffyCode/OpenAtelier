/** What is said of a name while it is typed. */
import { expect, it } from 'vitest'
import { checkNewName, checkOtherName, stemLength, type Sibling } from '../src/client/names.ts'

const SIBLINGS: readonly Sibling[] = [{ name: 'src', type: 'directory' }, { name: 'Readme.md', type: 'file' }]

it.each([
  ['a.ts', undefined], ['', 'name.empty'], ['  ', 'name.empty'], ['.', 'name.dots'], ['a/../b', 'name.dots'], ['/a', 'name.gap'], ['a//b', 'name.gap'],
  ['readme.md', 'name.taken'], ['src', 'name.taken'], ['src/', 'name.taken'], ['Readme.md/a', 'name.throughFile'], [' a', 'name.spaces'],
  ['src/a.ts', 'name.folders'], ['x/y/z.ts', 'name.folders'], ['.env', undefined], ['x/', undefined],
])('says of a new entry called “%s”: %s', (text, key) => {
  expect(checkNewName(text, SIBLINGS)?.key).toBe(key)
})

it('tells how many folders a new name goes through', () => {
  expect(checkNewName('x/y/z.ts', SIBLINGS)).toEqual({ level: 'info', key: 'name.folders', params: { count: '2' } })
})

it.each([
  ['Readme.md', undefined], ['README.md', undefined], ['SRC', 'name.taken'], ['a/b', 'name.slash'], ['', 'name.empty'], ['..', 'name.dots'],
  ['notes ', 'name.spaces'],
])('says of “Readme.md” renamed to “%s”: %s', (text, key) => {
  expect(checkOtherName(text, 'Readme.md', SIBLINGS)?.key).toBe(key)
})

it.each([['a.test.ts', false, 6], ['.env', false, 4], ['Makefile', false, 8], ['v1.2', true, 4]])('selects all of “%s” but its extension', (name, isFolder, length) => {
  expect(stemLength(name, isFolder)).toBe(length)
})
