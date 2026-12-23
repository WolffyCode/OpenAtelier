/** Names compared and made, paths as they are typed, and which rows are drawn. */
import { expect, it } from 'vitest'
import { ROW_HEIGHT, rowsDrawn, scrollTopFor, TILE, tilesAcross, tilesDrawn } from '../src/client/model/drawn-range.ts'
import { extensionOf, foldName, freeName, hitIn, problemOf, stemLengthOf, typedOn } from '../src/client/model/names.ts'
import { completedPath, folderAsTyped, folderOf, isPath, nameOf, pathIn, readPath, shownPath, stepsTo } from '../src/client/model/paths.ts'

it('compares names composed and without case', () => {
  const decomposed = 'Cafe\u0301'
  expect(foldName(decomposed)).toBe('café')
  expect(hitIn(decomposed, 'FÉ')).toEqual({ start: 2, end: 4 })
  expect(hitIn('name', '')).toBeUndefined()
  expect(problemOf('CAFÉ', [decomposed])).toBe('taken')
  expect(['', '.', '..', 'a/b', 'a:b', String.raw`a\b`].map(name => problemOf(name, []))).toEqual(Array.from({ length: 6 }, () => 'invalid'))
})

it('counts before the extension of a file, and after the name of a folder', () => {
  expect([extensionOf('a.TAR.GZ'), extensionOf('.zshrc'), extensionOf('Makefile')]).toEqual(['gz', '', ''])
  expect([stemLengthOf('a.txt', false), stemLengthOf('a.txt', true)]).toEqual([1, 5])
  expect(freeName('a.txt', false, ['A.TXT', 'a 2.txt'])).toBe('a 3.txt')
  expect(freeName('a.b', true, ['a.b'])).toBe('a.b 2')
})

it('puts letters together that are typed one after another', () => {
  const first = typedOn(undefined, 's', 1000)
  const second = typedOn(first, 'h', 1500)
  expect([second.letters, typedOn(second, 'x', 2500).letters]).toEqual(['sh', 'x'])
})

it('takes paths of a Mac and of Windows apart', () => {
  expect([folderOf('/a/b'), folderOf('/a'), folderOf('/')]).toEqual(['/a', '/', undefined])
  expect([folderOf(String.raw`C:\a\b`), folderOf(String.raw`C:\a`), folderOf('C:\\')]).toEqual([String.raw`C:\a`, 'C:\\', undefined])
  expect([nameOf('/a/b'), nameOf('/'), pathIn('/', 'a'), pathIn(String.raw`C:\a`, 'b')]).toEqual(['b', '/', '/a', String.raw`C:\a\b`])
  expect(stepsTo('/a/b', () => 'Disk').map(({ name, path }) => [name, path])).toEqual([['Disk', '/'], ['a', '/a'], ['b', '/a/b']])
  expect([shownPath('/Users/me/a', '/Users/me'), shownPath('/Users/me', '/Users/me'), shownPath('/Users/menu', '/Users/me')])
    .toEqual(['~/a', '~', '/Users/menu'])
})

it('reads what is typed as a path, and goes on with it as far as one way leads', () => {
  expect(['/a', '~', '~/a', 'C:\\', 'name', 'a/b'].map(isPath)).toEqual([true, true, true, true, false, false])
  expect(readPath('~/wor', '/Users/me')).toEqual({ folder: '/Users/me', lastName: 'wor', target: '/Users/me/wor' })
  expect(readPath('~/', '/Users/me')).toEqual({ folder: '/Users/me', lastName: '', target: '/Users/me' })
  expect([completedPath('~/wor', ['work']), completedPath('/a/s', ['shop', 'Shore']), completedPath('/a/x', [])])
    .toEqual(['~/work/', '/a/sho', '/a/x'])
  expect([folderAsTyped('/'), folderAsTyped('~/a')]).toEqual(['/', '~/a/'])
})

it('draws what is in sight and a little beyond of any number of items', () => {
  const viewport = { scrollTop: 50_000 * ROW_HEIGHT, width: 450, height: 480 }
  const rows = rowsDrawn(100_000, viewport)
  expect(rows.end - rows.first).toBeLessThan(40)
  expect([rows.first, rows.height]).toEqual([49_992, 100_000 * ROW_HEIGHT])
  const across = tilesAcross(viewport.width)
  const tiles = tilesDrawn(10, across, { ...viewport, scrollTop: 0 })
  expect([across, tiles]).toEqual([4, { first: 0, end: 10, height: 3 * TILE.height }])
  expect([scrollTopFor(0, 24, { ...viewport, scrollTop: 100 }), scrollTopFor(5, 24, { ...viewport, scrollTop: 100 })]).toEqual([0, 100])
})
