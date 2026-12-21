/**
 * What a tree changes on disk, over real folders of the test's own: nothing is written over, nothing leads out of the
 * tree, and what fails leaves everything as it was or says what is not. The trash is a folder here; the computer's own
 * is never touched.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileChanges } from '../src/host/file-changes.ts'
import { folderTrash, type MoveToTrash } from '../src/host/trash.ts'
import type { OnTaken, TransferFrame, TransferRequest, TreePlace } from '../src/types.ts'

let base: string
let root: string
let outside: string
let trash: string
let changes: FileChanges

function changesWith(over: { readonly moveToTrash?: MoveToTrash; readonly protectedFolders?: readonly string[] } = {}): FileChanges {
  return new FileChanges({ moveToTrash: folderTrash(trash), protectedFolders: [], report: () => {}, ...over })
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
    await expect(changes.create({ folder: at(''), path: 'a.ts', isFolder: false })).resolves.toEqual({ existing: 0 })
    await expect(changes.create({ folder: at(''), path: 'src/lib/b.ts', isFolder: false })).resolves.toEqual({ existing: 0 })
    await expect(changes.create({ folder: at(''), path: 'src/empty', isFolder: true })).resolves.toEqual({ existing: 1 })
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

describe('moving and renaming', () => {
  it('renames, moves folders whole, and changes only the case of a name', async () => {
    mkdirSync(join(root, 'src'))
    write('src/a.ts', 'a')
    write('readme.md', 'r')
    expect(await run(transfer('move', 'src', '', 'lib'))).toEqual([{ type: 'done', name: 'lib' }])
    expect(await run(transfer('move', 'readme.md', '', 'README.md'))).toEqual([{ type: 'done', name: 'README.md' }])
    expect(await run(transfer('move', 'README.md', 'lib', 'README.md'))).toEqual([{ type: 'done', name: 'README.md' }])
    expect([names(), names('lib'), read('lib/a.ts')]).toEqual([['lib'], ['README.md', 'a.ts'], 'a'])
    // Where it is already.
    expect(await run(transfer('move', 'lib', '', 'lib'))).toEqual([{ type: 'done', name: 'lib' }])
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
    expect(frames).toEqual([...Array.from({ length: 5 }, (_, index) => ({ type: 'progress', done: index + 1, total: 5 })), { type: 'done', name: 'copy' }])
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
    expect(made).toEqual(['a.test 副本.ts', 'a.test 副本 2.ts', 'a.test 副本 3.ts', 'v1.0 副本'].map(name => ({ type: 'done', name })))
    mkdirSync(join(root, 'other'))
    write('other/a.test.ts', 'other')
    expect(await run(transfer('move', 'a.test.ts', 'other', 'a.test.ts', { type: 'keep-both' }))).toEqual([{ type: 'done', name: 'a.test 2.ts' }])
    expect(read('other/a.test.ts')).toBe('other')
    // A free name is used as it is.
    expect((await run(transfer('copy', 'v1.0', 'other', 'v1.0', beside))).at(-1)).toEqual({ type: 'done', name: 'v1.0' })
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
        if (frames.length === 2) controller.abort(new Error('stopped'))
      }
    })()).rejects.toThrow('stopped')
    expect(frames).toHaveLength(2)
    expect(everything()).toEqual(before)
    // The reader goes away without a word.
    for await (const _ of changes.transfer(transfer('copy', 'src', '', 'copy'), new AbortController().signal)) break
    expect(everything()).toEqual(before)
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
    expect(await changes.restore([receipt])).toEqual([{ status: 'restored' }])
    expect([read('a'), read('sub/a')]).toEqual(['new', 'old'])
    // With nothing in the way there is nothing to replace.
    expect(await run(transfer('move', 'a', 'sub', 'b', { type: 'replace' }))).toEqual([{ type: 'done', name: 'b' }])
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

describe('the trash', () => {
  it('takes what it can, tells the rest apart, and gives back each to its place', async () => {
    mkdirSync(join(root, 'src'))
    write('src/a', 'a')
    write('b', 'b')
    const results = await changes.trash([at('src'), at('gone'), at('b')])
    expect(results.map(result => result.status === 'failed' ? result.code : result.status)).toEqual(['trashed', 'file-change/not-found', 'trashed'])
    expect(names()).toEqual([])
    const receipts = results.flatMap(result => result.status === 'trashed' ? [result.receipt] : [])
    expect(await changes.restore(receipts)).toEqual([{ status: 'restored' }, { status: 'restored' }])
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
    const broken = new FileChanges({ moveToTrash: () => Promise.reject(new Error('broke')), protectedFolders: [], report })
    expect(await broken.trash([at('a')])).toEqual([{ status: 'failed', code: 'file-change/failed' }])
    expect(report).toHaveBeenCalledOnce()
    expect(existsSync(join(root, 'a'))).toBe(true)
  })
})
