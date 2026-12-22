/**
 * What a tree changes on disk, over real folders of the test's own: nothing is written over, nothing leads out of the
 * tree, and what fails leaves everything as it was or says what is not. The trash is a folder here; the computer's own
 * is never touched.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { COPYING_FOLDER } from '../src/copying-folder.ts'
import { noClipboard } from '../src/host/clipboard.ts'
import { FileChanges } from '../src/host/file-changes.ts'
import { folderTrash, type MoveToTrash } from '../src/host/trash.ts'
import type { FileChangeErrorDetails, OnTaken, TransferFrame, TransferRequest, TreePlace } from '../src/types.ts'

let base: string
let root: string
let outside: string
let trash: string
let changes: FileChanges

function changesWith(over: { readonly moveToTrash?: MoveToTrash; readonly protectedFolders?: readonly string[] } = {}): FileChanges {
  return new FileChanges({ putOnClipboard: noClipboard, moveToTrash: folderTrash(trash), protectedFolders: [], report: () => {}, ...over })
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'oa-files-')))
  root = join(base, '工作 目录')
  outside = join(base, 'outside')
  trash = join(base, 'trash')
  mkdirSync(root)
  mkdirSync(outside)
  changes = changesWith()
})

afterEach(() => { rmSync(base, { recursive: true, force: true }) })

const at = (path: string): TreePlace => ({ root, path })
const write = (path: string, text: string): void => { writeFileSync(join(root, path), text) }
const read = (path: string): string => readFileSync(join(root, path), 'utf8')
const names = (path = ''): string[] => readdirSync(join(root, path)).toSorted()

/** Every name below the test's folder, to see that nothing at all changed. */
function everything(): string[] {
  return readdirSync(base, { recursive: true }).map(String).toSorted()
}

async function codeOf(done: Promise<unknown>): Promise<unknown> {
  try {
    await done
  } catch (error) {
    return Reflect.get(error as object, 'code')
  }
  return 'done'
}

const ANY_MARK: unknown = expect.any(String)
/** The last frame of a transfer that put the item under a name. */
const doneAs = (name: string): unknown => ({ type: 'done', name, mark: ANY_MARK })

/** The mark a transfer left. */
function markIn(frames: readonly TransferFrame[]): string {
  const done = frames.at(-1)
  if (done?.type !== 'done') throw new Error('the transfer did not come to its end')
  return done.mark
}

/** Run a transfer to its end. */
async function run(request: TransferRequest, on = changes, signal = new AbortController().signal): Promise<readonly TransferFrame[]> {
  const frames: TransferFrame[] = []
  for await (const frame of on.transfer(request, signal)) frames.push(frame)
  return frames
}

function transfer(mode: 'move' | 'copy', source: string, folder: string, name: string, onTaken: OnTaken = { type: 'fail' }): TransferRequest {
  return { mode, source: at(source), folder: at(folder), name, onTaken }
}

describe('create', () => {
  it('makes a file, a folder, and the folders on the way, and tells how much was there', async () => {
    await expect(changes.create({ folder: at(''), path: 'a.ts', isFolder: false })).resolves.toEqual({ existing: 0, mark: ANY_MARK })
    await expect(changes.create({ folder: at(''), path: 'src/lib/b.ts', isFolder: false })).resolves.toEqual({ existing: 0, mark: ANY_MARK })
    await expect(changes.create({ folder: at(''), path: 'src/empty', isFolder: true })).resolves.toEqual({ existing: 1, mark: ANY_MARK })
    expect([names(), names('src'), names('src/lib'), read('src/lib/b.ts')]).toEqual([['a.ts', 'src'], ['empty', 'lib'], ['b.ts'], ''])
  })

  it('leaves what is there, and takes back the folders it made on the way', async () => {
    write('a.ts', 'mine')
    mkdirSync(join(root, 'src'))
    expect(await codeOf(changes.create({ folder: at(''), path: 'a.ts', isFolder: false }))).toBe('file-change/name-taken')
    expect(await codeOf(changes.create({ folder: at(''), path: 'src', isFolder: true }))).toBe('file-change/name-taken')
    expect(await codeOf(changes.create({ folder: at(''), path: `new/deep/${'x'.repeat(300)}`, isFolder: false }))).toBe('file-change/invalid-name')
    // A file is no folder to go through.
    expect(await codeOf(changes.create({ folder: at(''), path: 'a.ts/b', isFolder: false }))).toBe('file-change/not-a-folder')
    expect([names(), read('a.ts')]).toEqual([['a.ts', 'src'], 'mine'])
  })

  it.each(['', '.', '..', '../out', 'a//b', '/a', 'a/../../out', 'a\0b'])('refuses the name %j', async (path) => {
    const before = everything()
    expect(await codeOf(changes.create({ folder: at(''), path, isFolder: true }))).toBe('file-change/invalid-name')
    expect(everything()).toEqual(before)
  })
})

describe('staying in the tree', () => {
  it('refuses every way out, written or through a link, for each change', async () => {
    writeFileSync(join(outside, 'secret'), 'theirs')
    symlinkSync(outside, join(root, 'way-out'))
    write('a', 'mine')
    const before = everything()
    for (const place of [at('../outside'), at('way-out'), { root: 'relative', path: 'a' }, at('src/../../outside')]) {
      expect(await codeOf(changes.create({ folder: place, path: 'new', isFolder: false }))).toBe('file-change/outside')
      expect(await codeOf(run({ mode: 'copy', source: at('a'), folder: place, name: 'a', onTaken: { type: 'fail' } }))).toBe('file-change/outside')
    }
    for (const source of [at('../outside/secret'), at('way-out/secret')]) {
      expect(await codeOf(run({ mode: 'move', source, folder: at(''), name: 'got', onTaken: { type: 'fail' } }))).toBe('file-change/outside')
      expect(await changes.trash([source])).toEqual([{ status: 'failed', code: 'file-change/outside' }])
    }
    expect(await codeOf(changes.create({ folder: at(''), path: 'way-out/new', isFolder: false }))).toBe('file-change/outside')
    expect(everything()).toEqual(before)
  })

  it('takes a link itself, never what it leads to', async () => {
    writeFileSync(join(outside, 'theirs'), 'theirs')
    symlinkSync(outside, join(root, 'link'))
    symlinkSync('nowhere', join(root, 'broken'))
    mkdirSync(join(root, 'sub'))
    await run(transfer('move', 'link', 'sub', 'link'))
    await run(transfer('copy', 'broken', 'sub', 'broken'))
    expect([readlinkSync(join(root, 'sub/link')), readlinkSync(join(root, 'sub/broken'))]).toEqual([outside, 'nowhere'])
    await changes.trash([at('sub/link')])
    expect(names('sub')).toEqual(['broken'])
    expect(readdirSync(outside)).toEqual(['theirs'])
  })

  it('keeps the tree\'s own directory and whatever holds a protected folder', async () => {
    mkdirSync(join(root, 'home', 'me'), { recursive: true })
    const careful = changesWith({ protectedFolders: [join(root, 'home', 'me'), join(root, 'gone')] })
    expect(await careful.trash([at(''), at('home'), at('home/me')])).toEqual(Array.from({ length: 3 }, () => ({ status: 'failed', code: 'file-change/protected' })))
    expect(await codeOf(run(transfer('move', 'home', '', 'house'), careful))).toBe('file-change/protected')
    // A copy leaves it where it is.
    await run(transfer('copy', 'home', '', 'house'), careful)
    expect(names()).toEqual(['home', 'house'])
  })
})

describe('a folder that must stay', () => {
  /** Whether the disk of the test takes names in another case for the same, as most Mac disks do. */
  const respells = (): boolean => {
    write('Probe', '')
    const isSame = existsSync(join(root, 'pROBE'))
    rmSync(join(root, 'Probe'))
    return isSame
  }

  it('stays under every spelling of its name, and so does what a copy or a replacement would swallow', async () => {
    if (!respells()) return
    mkdirSync(join(root, 'AppData', 'inside'), { recursive: true })
    mkdirSync(join(root, 'Caf\u00e9'))
    const careful = changesWith({ protectedFolders: [join(root, 'AppData', 'inside'), join(root, 'Caf\u00e9')] })
    const before = everything()
    for (const spelling of ['appdata', 'APPDATA', 'AppData/INSIDE', 'cafe\u0301', 'CAF\u00c9']) {
      expect(await careful.trash([at(spelling)])).toEqual([{ status: 'failed', code: 'file-change/protected' }])
      expect(await codeOf(run(transfer('move', spelling, '', 'elsewhere'), careful))).toBe('file-change/protected')
    }
    expect(await codeOf(run(transfer('copy', 'appdata', 'AppData/inside', 'copy')))).toBe('file-change/into-itself')
    mkdirSync(join(root, 'AppData', 'inside', 'APPDATA'))
    expect(await codeOf(run(transfer('move', 'AppData/inside/APPDATA', '', 'appData', { type: 'replace' })))).toBe('file-change/into-itself')
    rmSync(join(root, 'AppData', 'inside', 'APPDATA'), { recursive: true })
    expect(everything()).toEqual(before)
  })
})

describe('taking a change back', () => {
  it('leaves an item that was changed, or is another by now', async () => {
    const { mark } = await changes.create({ folder: at(''), path: 'a', isFolder: false })
    write('a', 'written since')
    expect(await changes.trash([{ ...at('a'), expected: mark }])).toEqual([{ status: 'failed', code: 'file-change/changed-since' }])
    const { mark: folderMark } = await changes.create({ folder: at(''), path: 'new/deep/b', isFolder: false })
    // What the Finder writes into a folder that is looked at is nobody's work.
    write('new/deep/.DS_Store', '')
    write('new/deep/more', '')
    expect(await changes.trash([{ ...at('new'), expected: folderMark }])).toEqual([{ status: 'failed', code: 'file-change/changed-since' }])
    rmSync(join(root, 'new/deep/more'))
    expect(await changes.trash([{ ...at('new'), expected: folderMark }])).toMatchObject([{ status: 'trashed' }])
    expect(names()).toEqual(['a'])
  })

  it('moves back what was written in, and not another item of the same name', async () => {
    mkdirSync(join(root, 'sub'))
    write('a', 'mine')
    const mark = markIn(await run(transfer('move', 'a', 'sub', 'a')))
    write('sub/a', 'mine, written since')
    const back: TransferRequest = { mode: 'move', source: { ...at('sub/a'), expected: mark }, folder: at(''), name: 'a', onTaken: { type: 'fail' } }
    expect(await run(back)).toEqual([{ type: 'done', name: 'a', mark }])
    await run(transfer('move', 'a', 'sub', 'a'))
    // Kept beside, so that its number on the disk is not given to the next file.
    await run(transfer('move', 'sub/a', 'sub', 'kept'))
    write('sub/a', 'theirs')
    expect(await codeOf(run(back))).toBe('file-change/changed-since')
    expect([names(), read('sub/a')]).toEqual([['sub'], 'theirs'])
  })

  it('gives back only what it put in the trash, and only into the folder it was in', async () => {
    mkdirSync(join(root, 'src'))
    write('src/a', 'mine')
    const [result] = await changes.trash([at('src/a')])
    const receipt = result?.status === 'trashed' ? result.receipt : ''
    const [own = ''] = readdirSync(trash)
    const trashed = join(trash, own, 'a')
    // Emptied, and the name taken by something else.
    renameSync(trashed, join(outside, 'kept'))
    writeFileSync(trashed, 'theirs')
    expect(await changes.restore([receipt])).toEqual([{ status: 'failed', code: 'file-change/changed-since' }])
    rmSync(trashed)
    renameSync(join(outside, 'kept'), trashed)
    renameSync(join(root, 'src'), join(root, 'was'))
    symlinkSync(outside, join(root, 'src'))
    expect(await changes.restore([receipt])).toEqual([{ status: 'failed', code: 'file-change/outside' }])
    expect([readdirSync(outside), names('was')]).toEqual([[], []])
    rmSync(join(root, 'src'))
    renameSync(join(root, 'was'), join(root, 'src'))
    expect(await changes.restore([receipt])).toEqual([{ status: 'restored', name: 'a', mark: ANY_MARK }])
    expect(read('src/a')).toBe('mine')
  })
})

describe('the folder a copy is put together in', () => {
  it('is never one a link leads to, or a file', async () => {
    write('a', 'a')
    symlinkSync(outside, join(root, COPYING_FOLDER))
    expect(await codeOf(run(transfer('copy', 'a', '', 'b')))).toBe('file-change/outside')
    expect([readdirSync(outside), names()]).toEqual([[], [COPYING_FOLDER, 'a']])
    rmSync(join(root, COPYING_FOLDER))
    write(COPYING_FOLDER, 'a file')
    expect(await codeOf(run(transfer('copy', 'a', '', 'b')))).toBe('file-change/outside')
    expect(names()).toEqual([COPYING_FOLDER, 'a'])
  })

  it('loses what was cut off with the application, and keeps what another copy or anybody else has in it', async () => {
    write('a', 'a')
    const staging = join(root, COPYING_FOLDER)
    mkdirSync(join(staging, 'cut-off', 'deep'), { recursive: true })
    // This process's number, given out again since.
    writeFileSync(join(staging, 'cut-off.lock'), `${String(process.pid)}\nThu Jan  1 00:00:00 1970\n`)
    mkdirSync(join(staging, 'theirs'))
    await withFileLock(join(staging, 'running'), async () => {
      mkdirSync(join(staging, 'running'))
      await run(transfer('copy', 'a', '', 'b'))
    }, { recordsStart: true })
    expect([names(), readdirSync(staging).toSorted()]).toEqual([[COPYING_FOLDER, 'a', 'b'], ['running', 'theirs']])
  })
})

describe('moving and renaming', () => {
  it('renames, moves folders whole, and changes only the case of a name', async () => {
    mkdirSync(join(root, 'src'))
    write('src/a.ts', 'a')
    write('readme.md', 'r')
    expect(await run(transfer('move', 'src', '', 'lib'))).toEqual([doneAs('lib')])
    expect(await run(transfer('move', 'readme.md', '', 'README.md'))).toEqual([doneAs('README.md')])
    expect(await run(transfer('move', 'README.md', 'lib', 'README.md'))).toEqual([doneAs('README.md')])
    expect([names(), names('lib'), read('lib/a.ts')]).toEqual([['lib'], ['README.md', 'a.ts'], 'a'])
    // Where it is already.
    expect(await run(transfer('move', 'lib', '', 'lib'))).toEqual([doneAs('lib')])
  })

  it('never writes over a file, a folder, an empty folder or a link', async () => {
    write('a', 'mine')
    write('taken', 'theirs')
    mkdirSync(join(root, 'full'))
    write('full/x', 'x')
    mkdirSync(join(root, 'empty'))
    symlinkSync('nowhere', join(root, 'broken'))
    mkdirSync(join(root, 'folder'))
    const before = everything()
    for (const taken of ['taken', 'full', 'empty', 'broken']) {
      expect(await codeOf(run(transfer('move', 'a', '', taken)))).toBe('file-change/name-taken')
      expect(await codeOf(run(transfer('move', 'folder', '', taken)))).toBe('file-change/name-taken')
      expect(await codeOf(run(transfer('copy', 'a', '', taken)))).toBe('file-change/name-taken')
      expect(await codeOf(run(transfer('copy', 'folder', '', taken)))).toBe('file-change/name-taken')
    }
    expect([everything(), read('taken')]).toEqual([before, 'theirs'])
  })

  it('refuses a folder into itself, a missing one, and a name with a separator', async () => {
    mkdirSync(join(root, 'src', 'lib'), { recursive: true })
    for (const mode of ['move', 'copy'] as const) {
      expect(await codeOf(run(transfer(mode, 'src', 'src/lib', 'src')))).toBe('file-change/into-itself')
      expect(await codeOf(run(transfer(mode, 'src', 'src', 'src')))).toBe('file-change/into-itself')
      expect(await codeOf(run(transfer(mode, 'gone', '', 'x')))).toBe('file-change/not-found')
      expect(await codeOf(run(transfer(mode, 'src', '', 'a/b')))).toBe('file-change/invalid-name')
    }
    expect(names()).toEqual(['src'])
  })

  it.skipIf(process.getuid?.() === 0)('says when the system does not allow it, with everything in place', async () => {
    mkdirSync(join(root, 'locked'))
    write('locked/a', 'a')
    write('b', 'b')
    chmodSync(join(root, 'locked'), 0o500)
    try {
      expect(await codeOf(run(transfer('move', 'locked/a', '', 'a')))).toBe('file-change/no-permission')
      expect(await codeOf(run(transfer('copy', 'b', 'locked', 'b')))).toBe('file-change/no-permission')
      expect(await codeOf(changes.create({ folder: at('locked'), path: 'new', isFolder: false }))).toBe('file-change/no-permission')
      expect(await changes.trash([at('locked/a')])).toEqual([{ status: 'failed', code: 'file-change/no-permission' }])
    } finally {
      chmodSync(join(root, 'locked'), 0o755)
    }
    expect([names(), names('locked')]).toEqual([['b', 'locked'], ['a']])
  })
})

describe('copying', () => {
  it('copies all that is in a folder, with links, rights and times, and tells how far it is', async () => {
    mkdirSync(join(root, 'src', 'lib'), { recursive: true })
    write('src/run.sh', 'echo')
    write('src/lib/a', 'a')
    symlinkSync('../run.sh', join(root, 'src/lib/link'))
    chmodSync(join(root, 'src/run.sh'), 0o755)
    chmodSync(join(root, 'src/lib'), 0o555)
    const frames = await run(transfer('copy', 'src', '', 'copy'))
    expect(frames.at(-1)).toEqual(doneAs('copy'))
    // How often it tells depends on the system; the last time all of it is done.
    expect(frames.at(-2)).toEqual({ type: 'progress', done: 5, total: 5 })
    expect([names(), names('copy'), names('copy/lib'), readlinkSync(join(root, 'copy/lib/link'))]).toEqual([['copy', 'src'], ['lib', 'run.sh'], ['a', 'link'], '../run.sh'])
    const [before, after] = ['src', 'copy'].map(folder => statSync(join(root, folder, 'run.sh')))
    expect(after?.mode).toBe(before?.mode)
    expect(after?.mtimeMs).toBeCloseTo(before?.mtimeMs ?? 0, 1)
    expect(lstatSync(join(root, 'copy/lib')).mode & 0o777).toBe(0o555)
    for (const folder of ['src/lib', 'copy/lib']) chmodSync(join(root, folder), 0o755)
  })

  it('names a copy beside the original by the word given, then by number', async () => {
    write('a.test.ts', 'a')
    mkdirSync(join(root, 'v1.0'))
    const beside = { type: 'keep-both', word: '副本' } as const
    const made: unknown[] = []
    for (const source of ['a.test.ts', 'a.test.ts', 'a.test.ts', 'v1.0']) made.push((await run(transfer('copy', source, '', source, beside))).at(-1))
    expect(made).toEqual(['a.test 副本.ts', 'a.test 副本 2.ts', 'a.test 副本 3.ts', 'v1.0 副本'].map(doneAs))
    mkdirSync(join(root, 'other'))
    write('other/a.test.ts', 'other')
    expect(await run(transfer('move', 'a.test.ts', 'other', 'a.test.ts', { type: 'keep-both' }))).toEqual([doneAs('a.test 2.ts')])
    expect(read('other/a.test.ts')).toBe('other')
    // A free name is used as it is.
    expect((await run(transfer('copy', 'v1.0', 'other', 'v1.0', beside))).at(-1)).toEqual(doneAs('v1.0'))
  })

  it('leaves nothing behind when it is stopped or cannot go on', async () => {
    mkdirSync(join(root, 'src'))
    for (const name of ['a', 'b', 'c']) write(`src/${name}`, name)
    const before = everything()
    const controller = new AbortController()
    const frames: TransferFrame[] = []
    await expect((async () => {
      for await (const frame of changes.transfer(transfer('copy', 'src', '', 'copy'), controller.signal)) {
        frames.push(frame)
        controller.abort(new Error('stopped'))
      }
    })()).rejects.toThrow('stopped')
    expect(frames).toMatchObject([{ type: 'progress' }])
    expect(everything()).toEqual(before)
    // The reader goes away without a word.
    for await (const _ of changes.transfer(transfer('copy', 'src', '', 'copy'), new AbortController().signal)) break
    expect(everything()).toEqual(before)
  })
})

it('says that a name is taken before it copies anything', async () => {
  mkdirSync(join(root, 'big'))
  write('big/x', 'x')
  mkdirSync(join(root, 'into', 'big'), { recursive: true })
  const firstFrame = (name: string) => changes.transfer(transfer('copy', 'big', 'into', name), new AbortController().signal).next()
  expect(await codeOf(firstFrame('big'))).toBe('file-change/name-taken')
  expect((await firstFrame('free')).value).toMatchObject({ type: 'progress' })
})

describe('bringing two folders together', () => {
  it('tells what has the name, and what is in a folder without what systems write there', async () => {
    mkdirSync(join(root, 'a', 'sub'), { recursive: true })
    mkdirSync(join(root, 'b', 'a'), { recursive: true })
    write('a/x', '')
    write('a/.DS_Store', '')
    write('b/x', '')
    symlinkSync(outside, join(root, 'a', 'way-out'))
    const meetingOf = async (request: TransferRequest): Promise<unknown> =>
      run(request).catch((error: unknown) => {
        const { source, occupant } = Reflect.get(error as object, 'details') as FileChangeErrorDetails
        return [source, occupant]
      })
    expect(await meetingOf(transfer('move', 'a', 'b', 'a'))).toEqual(['folder', 'folder'])
    expect(await meetingOf(transfer('copy', 'a', 'b', 'x'))).toEqual(['folder', 'other'])
    expect(await meetingOf(transfer('copy', 'a/x', 'b', 'a'))).toEqual(['other', 'folder'])
    expect(await changes.contents(at('a'))).toEqual({ names: ['sub', 'way-out', 'x'] })
    expect(await changes.contents(at('b/a'))).toEqual({ names: [], emptyMark: ANY_MARK })
    expect(await codeOf(changes.contents(at('a/way-out')))).toBe('file-change/outside')
    expect(await codeOf(changes.contents(at('a/x')))).toBe('file-change/not-a-folder')
  })
})

describe('writing a picture', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

  it('makes a new file, beside one of that name, and takes nothing that is no picture', async () => {
    const request = { folder: at(''), name: '截屏.png', data: PNG.toString('base64') }
    expect([(await changes.writePicture(request)).name, (await changes.writePicture(request)).name]).toEqual(['截屏.png', '截屏 2.png'])
    expect(readFileSync(join(root, '截屏 2.png')).equals(PNG)).toBe(true)
    expect(await codeOf(changes.writePicture({ ...request, data: Buffer.from('#!/bin/sh').toString('base64') }))).toBe('file-change/unsupported')
    expect(await codeOf(changes.writePicture({ ...request, name: '../out.png' }))).toBe('file-change/invalid-name')
    expect(names()).toEqual(['截屏 2.png', '截屏.png'])
  })
})

describe('offering files to other programs', () => {
  it('puts what is in the tree on the clipboard, and nothing else', async () => {
    write('a', '')
    symlinkSync(outside, join(root, 'way-out'))
    const putOnClipboard = vi.fn(() => Promise.resolve())
    const offering = new FileChanges({ putOnClipboard, moveToTrash: folderTrash(trash), protectedFolders: [], report: () => {} })
    await offering.offer([at('a'), at('way-out')])
    expect(putOnClipboard).toHaveBeenCalledExactlyOnceWith([join(root, 'a'), join(root, 'way-out')])
    expect(await codeOf(offering.offer([at('gone')]))).toBe('file-change/not-found')
    expect(await codeOf(offering.offer([at('../outside')]))).toBe('file-change/outside')
    expect(putOnClipboard).toHaveBeenCalledOnce()
  })
})

describe('replacing', () => {
  it('puts what is in the way in the trash, from where it can come back', async () => {
    write('a', 'new')
    mkdirSync(join(root, 'sub'))
    write('sub/a', 'old')
    const [done] = await run(transfer('move', 'a', 'sub', 'a', { type: 'replace' }))
    expect([names(), read('sub/a')]).toEqual([['sub'], 'new'])
    const receipt = done?.type === 'done' ? done.replaced ?? '' : ''
    expect(await changes.restore([receipt])).toEqual([{ status: 'failed', code: 'file-change/name-taken' }])
    await run(transfer('move', 'sub/a', '', 'a'))
    expect(await changes.restore([receipt])).toEqual([{ status: 'restored', name: 'a', mark: ANY_MARK }])
    expect([read('a'), read('sub/a')]).toEqual(['new', 'old'])
    // With nothing in the way there is nothing to replace.
    expect(await run(transfer('move', 'a', 'sub', 'b', { type: 'replace' }))).toEqual([doneAs('b')])
  })

  it('gives back what it replaced under its own spelling', async () => {
    write('Caf\u00e9', 'theirs')
    // A disk that tells the two spellings apart has nothing to replace.
    if (!existsSync(join(root, 'cafe\u0301'))) return
    mkdirSync(join(root, 'sub'))
    write('sub/cafe\u0301', 'mine')
    const [done] = await run(transfer('move', 'sub/cafe\u0301', '', 'cafe\u0301', { type: 'replace' }))
    expect([names(), read('cafe\u0301')]).toEqual([['cafe\u0301', 'sub'], 'mine'])
    await run(transfer('move', 'cafe\u0301', 'sub', 'cafe\u0301'))
    await changes.restore([done?.type === 'done' ? done.replaced ?? '' : ''])
    expect([names(), read('Caf\u00e9')]).toEqual([['Caf\u00e9', 'sub'], 'theirs'])
  })

  it('does not replace the item itself, a folder it is in, or anything when the trash refuses', async () => {
    mkdirSync(join(root, 'a', 'a'), { recursive: true })
    write('a/a/x', 'x')
    write('b', 'b')
    write('c', 'c')
    const before = everything()
    expect(await codeOf(run(transfer('move', 'a/a', '', 'a', { type: 'replace' })))).toBe('file-change/into-itself')
    expect(await codeOf(run(transfer('copy', 'b', '', 'b', { type: 'replace' })))).toBe('file-change/into-itself')
    const full = changesWith({ moveToTrash: paths => Promise.resolve(paths.map(() => ({ code: 'file-change/trash-unavailable' }))) })
    expect(await codeOf(run(transfer('move', 'b', '', 'c', { type: 'replace' }), full))).toBe('file-change/trash-unavailable')
    expect(everything()).toEqual(before)
  })
})

it('hands over what it replaced when nothing could take its place and it could not go back', async () => {
  write('a', 'new')
  mkdirSync(join(root, 'sub'))
  write('sub/a', 'old')
  const report = vi.fn()
  // As the old one goes, something else takes its name.
  const raced = new FileChanges({
    putOnClipboard: noClipboard,
    protectedFolders: [], report, moveToTrash: async (paths) => {
      const moved = await folderTrash(trash)(paths)
      write('sub/a', 'theirs')
      return moved
    },
  })
  let details: unknown
  await run(transfer('move', 'a', 'sub', 'a', { type: 'replace' }), raced).catch((error: unknown) => { details = Reflect.get(error as object, 'details') })
  expect([read('a'), read('sub/a')]).toEqual(['new', 'theirs'])
  const { replaced } = details as { readonly replaced?: string }
  rmSync(join(root, 'sub/a'))
  expect(await raced.restore([replaced ?? ''])).toEqual([{ status: 'restored', name: 'a', mark: ANY_MARK }])
  expect(read('sub/a')).toBe('old')
  expect(report).toHaveBeenCalledOnce()
})

describe('the trash', () => {
  it('takes what it can, tells the rest apart, and gives back each to its place', async () => {
    mkdirSync(join(root, 'src'))
    write('src/a', 'a')
    write('b', 'b')
    const results = await changes.trash([at('src'), at('gone'), at('b')])
    expect(results.map(result => result.status === 'failed' ? result.code : result.status)).toEqual(['trashed', 'file-change/not-found', 'trashed'])
    expect(names()).toEqual([])
    const receipts = results.flatMap(result => result.status === 'trashed' ? [result.receipt] : [])
    expect(await changes.restore(receipts)).toEqual([{ status: 'restored', name: 'src', mark: ANY_MARK }, { status: 'restored', name: 'b', mark: ANY_MARK }])
    expect([names(), read('src/a')]).toEqual([['b', 'src'], 'a'])
    // Given back once, it is no longer there.
    expect(await changes.restore(receipts.slice(0, 1))).toEqual([{ status: 'failed', code: 'file-change/trash-emptied' }])
  })

  it('knows nothing but its own receipts, and says so when the trash was emptied', async () => {
    writeFileSync(join(outside, 'theirs'), 'theirs')
    expect(await changes.restore([join(outside, 'theirs'), '../x'])).toEqual(Array.from({ length: 2 }, () => ({ status: 'failed', code: 'file-change/trash-emptied' })))
    write('a', 'a')
    const [result] = await changes.trash([at('a')])
    rmSync(trash, { recursive: true })
    expect(await changes.restore([result?.status === 'trashed' ? result.receipt : ''])).toEqual([{ status: 'failed', code: 'file-change/trash-emptied' }])
  })

  it('reports a trash that broke, and leaves the items', async () => {
    write('a', 'a')
    const report = vi.fn()
    const broken = new FileChanges({ putOnClipboard: noClipboard, moveToTrash: () => Promise.reject(new Error('broke')), protectedFolders: [], report })
    expect(await broken.trash([at('a')])).toEqual([{ status: 'failed', code: 'file-change/failed' }])
    expect(report).toHaveBeenCalledOnce()
    expect(existsSync(join(root, 'a'))).toBe(true)
  })
})
