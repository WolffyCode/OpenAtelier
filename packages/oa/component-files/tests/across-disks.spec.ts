/**
 * Moving between two disks: a copy that is put in its place whole, and only then the original goes. The second disk is a
 * folder here that the system's calls are made to answer for as one: no file can be renamed or linked into or out of it.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import type { BigIntStats, RmOptions, StatOptions, Stats } from 'node:fs'
import type * as FileSystem from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { noClipboard } from '../src/host/clipboard.ts'
import { FileChanges } from '../src/host/file-changes.ts'
import { folderTrash } from '../src/host/trash.ts'
import type { TransferFrame, TransferRequest, TreePlace } from '../src/types.ts'

const OTHER_DISK = 'other-disk'
const failing = vi.hoisted(() => ({ removal: '' }))

vi.mock('node:fs/promises', async (importActual) => {
  const actual = await importActual<typeof FileSystem>()
  const isOther = (path: unknown): boolean => String(path).includes('other-disk')
  const refuse = (from: unknown, to: unknown): void => {
    if (isOther(from) !== isOther(to)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' })
  }
  const onItsDisk = (path: string, info: Stats | BigIntStats): Stats | BigIntStats => {
    if (!isOther(path)) return info
    return Object.assign(info, { dev: typeof info.dev === 'bigint' ? info.dev + 1n : info.dev + 1 })
  }
  return {
    ...actual,
    stat: async (path: string, options?: StatOptions) => onItsDisk(path, await actual.stat(path, options)),
    lstat: async (path: string, options?: StatOptions) => onItsDisk(path, await actual.lstat(path, options)),
    async link(from: string, to: string) {
      refuse(from, to)
      await actual.link(from, to)
    },
    async rename(from: string, to: string) {
      refuse(from, to)
      await actual.rename(from, to)
    },
    async rm(path: string, options: RmOptions) {
      if (path === failing.removal) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
      await actual.rm(path, options)
    },
  }
})

let base: string
let changes: FileChanges
const at = (path: string) => ({ root: base, path })
const names = (path: string): string[] => readdirSync(join(base, path)).toSorted()

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'oa-disks-')))
  mkdirSync(join(base, 'here', 'src'), { recursive: true })
  mkdirSync(join(base, OTHER_DISK))
  writeFileSync(join(base, 'here', 'src', 'a'), 'a')
  failing.removal = ''
  changes = new FileChanges({ putOnClipboard: noClipboard, protectedFolders: [], report: () => {}, moveToTrash: folderTrash(join(base, 'trash')) })
})
afterEach(() => { rmSync(base, { recursive: true, force: true }) })

async function move(source: TransferRequest['source'], folder: TreePlace): Promise<readonly TransferFrame[]> {
  const frames: TransferFrame[] = []
  const request: TransferRequest = { mode: 'move', source, folder, name: 'src', onTaken: { type: 'fail' } }
  for await (const frame of changes.transfer(request, new AbortController().signal)) frames.push(frame)
  return frames
}
const moveAcross = (): Promise<readonly TransferFrame[]> => move(at('here/src'), at(OTHER_DISK))

it('copies, puts the copy in place, takes the original away, and can bring it back', async () => {
  const frames = await moveAcross()
  expect(frames.map(frame => frame.type)).toEqual(['progress', 'done'])
  expect([names('here'), names(OTHER_DISK), names(`${OTHER_DISK}/src`)]).toEqual([[], ['src'], ['a']])
  const done = frames.at(-1)
  await move({ ...at(`${OTHER_DISK}/src`), expected: done?.type === 'done' ? done.mark : '' }, at('here'))
  expect([names('here/src'), names(OTHER_DISK)]).toEqual([['a'], []])
})

it('leaves the original when the name is taken, and nothing on the other disk', async () => {
  writeFileSync(join(base, OTHER_DISK, 'src'), 'theirs')
  await expect(moveAcross()).rejects.toMatchObject({ code: 'file-change/name-taken' })
  expect([names('here/src'), names(OTHER_DISK), readFileSync(join(base, OTHER_DISK, 'src'), 'utf8')]).toEqual([['a'], ['src'], 'theirs'])
})

it('says that the original could not all go, and keeps both', async () => {
  failing.removal = join(base, 'here', 'src')
  await expect(moveAcross()).rejects.toMatchObject({ code: 'file-change/source-left' })
  expect([names('here/src'), names(`${OTHER_DISK}/src`)]).toEqual([['a'], ['a']])
})
