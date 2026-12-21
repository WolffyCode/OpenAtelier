/** Which folder a command puts something in. */
import type { FileBrowserEntry } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { expect, it } from 'vitest'
import { folderFor } from '../src/client/menu.ts'
import { folderPathOf, pathIn } from '../src/client/paths.ts'

const entry = (path: string, type: FileBrowserEntry['type']): FileBrowserEntry =>
  ({ path, name: path.slice(path.lastIndexOf('/') + 1), type, isReadOnly: false })

it('puts into the folder a command is for, beside its file, or in the directory, and writes the path as the disk does', () => {
  expect(folderFor([entry('/work/src', 'directory')], '/work')).toBe('/work/src')
  expect(folderFor([entry('/work/a.ts', 'file')], '/work')).toBe('/work')
  expect(folderFor([entry('/work/src', 'directory'), entry('/work/a.ts', 'file')], '/work')).toBe('/work')
  expect(folderFor([], '/work')).toBe('/work')
  expect([folderPathOf('/a'), pathIn('/', 'a'), pathIn('/work', 'a/b')]).toEqual(['/', '/a', '/work/a/b'])
})
