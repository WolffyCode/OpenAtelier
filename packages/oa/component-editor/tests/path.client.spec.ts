import { expect, it } from 'vitest'
import { settledPath } from '../src/client/path.ts'

it.each([
  ['/work/a.md', '/work/a.md'],
  ['/work//a.md', '/work/a.md'],
  ['//work/a.md', '/work/a.md'],
  ['/work/./a.md', '/work/a.md'],
  ['/work/src/../a.md', '/work/a.md'],
  ['/../../work/a.md', '/work/a.md'],
  ['/work/a.md/', '/work/a.md'],
  ['/', '/'],
  // Names, not separators or dots of their own.
  ['/工作 目录/..a/b..md', '/工作 目录/..a/b..md'],
  ['/work/a\\b.md', '/work/a\\b.md'],
  ['C:/work//src\\..\\a.md', 'C:\\work\\a.md'],
  ['C:\\..\\a.md', 'C:\\a.md'],
  ['\\\\server\\share\\.\\a.md', '\\\\server\\share\\a.md'],
  ['\\\\server\\share\\..\\..\\a.md', '\\\\server\\share\\a.md'],
])('spells %s as %s, and leaves that as it is', (path, expected) => {
  expect(settledPath(path)).toBe(expected)
  expect(settledPath(expected)).toBe(expected)
})
