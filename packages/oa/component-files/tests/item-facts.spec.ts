/** What is told of one item, and how much is in a folder. */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { factsOf, sizeOf } from '../src/host/item-facts.ts'
import type { FolderSize } from '../src/types.ts'

let root: string
const at = (path: string) => ({ root, path })

beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-facts-'))) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

it('tells what an item is, how large, and where a link leads', async () => {
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'a.ts'), '12345')
  symlinkSync('src', join(root, 'way'))
  symlinkSync('nowhere', join(root, 'broken'))
  const file = await factsOf(at('a.ts'))
  expect(file).toMatchObject({ kind: 'file', size: 5 })
  expect(Math.abs(file.modifiedMs - Date.now())).toBeLessThan(60_000)
  expect(await factsOf(at('src'))).not.toHaveProperty('size')
  expect(await factsOf(at(''))).toMatchObject({ kind: 'folder' })
  expect(await factsOf(at('way'))).toMatchObject({ kind: 'link', target: 'src' })
  expect(await factsOf(at('broken'))).toMatchObject({ kind: 'link', target: 'nowhere', isBroken: true })
  await expect(factsOf(at('gone'))).rejects.toMatchObject({ code: 'file-change/not-found' })
  await expect(factsOf(at('../x'))).rejects.toMatchObject({ code: 'file-change/outside' })
})

it.skipIf(process.getuid?.() === 0)('tells that an item may not be changed', async () => {
  writeFileSync(join(root, 'a.ts'), '')
  chmodSync(join(root, 'a.ts'), 0o444)
  expect(await factsOf(at('a.ts'))).toMatchObject({ isReadOnly: true })
})

it('counts what is in a folder, follows no link, and stops when told to', async () => {
  mkdirSync(join(root, 'src/lib'), { recursive: true })
  writeFileSync(join(root, 'src/a.ts'), '123')
  writeFileSync(join(root, 'src/lib/b.ts'), '4567')
  symlinkSync(root, join(root, 'src/up'))
  const frames = async (signal: AbortSignal): Promise<readonly FolderSize[]> => {
    const told: FolderSize[] = []
    for await (const frame of sizeOf(at('src'), signal)) told.push(frame)
    return told
  }
  const last = (await frames(new AbortController().signal)).at(-1)
  expect(last).toMatchObject({ files: 3, isDone: true })
  expect(await frames(AbortSignal.abort())).toEqual([])
})
