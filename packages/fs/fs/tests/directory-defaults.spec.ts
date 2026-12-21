/** What a provider that only lists whole directories answers to the two calls made for large ones. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, vi } from 'vitest'
import { FileSystem, type FsDirEntry, type FsTargetKey } from '../src/index.ts'

const target = { targetKey: brandString<FsTargetKey>('/work'), displayPath: '/work' }

it('scans and describes from its listing', async () => {
  const children: FsDirEntry[] = [{ name: 'a.txt', type: 'file', size: 3, target }, { name: 'src', type: 'directory', target }]
  const listDir = vi.fn(() => Promise.resolve(children))
  // Only the listing is asked for here; a whole provider would add nothing to what is tested.
  const provider = Object.assign(Object.create(FileSystem.prototype) as FileSystem, { listDir, ctx: new Context() })
  await expect(provider.scanDir(target)).resolves.toEqual([{ name: 'a.txt', type: 'file' }, { name: 'src', type: 'directory' }])
  await expect(provider.describeEntries(target, ['src', 'gone', 'a.txt'])).resolves.toEqual([
    { name: 'src', type: 'directory' }, { name: 'a.txt', type: 'file', size: 3 },
  ])
})
