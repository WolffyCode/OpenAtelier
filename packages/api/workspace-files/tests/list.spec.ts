/** The `list` endpoint: file-kind gates, the workspace check for directories, what it tells of an entry, and its pages. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listInPages } from '../src/listing.ts'
import { DEFAULT_DIRECTORY_ORDER } from '../src/order.ts'
import { failureOf, listAll, pagesOf, openWorkspace, signal, type Harness, type Listing } from './harness.ts'

let harness: Harness
let workspace: string
let outside: string

beforeEach(async () => {
  harness = await openWorkspace('dsh-workspace-files-list-')
  workspace = harness.workspace
  outside = harness.outside
})

afterEach(async () => {
  await harness.dispose()
})

const list = (path: string): Promise<Listing> => listAll(harness.endpoint(), harness.scope, path)

/** Create a link to a directory: a Windows junction where junctions exist, a directory symlink elsewhere. */
const directoryLink = (target: string, link: string): Promise<void> =>
  symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')

describe('workspaceFiles.list — the happy path', () => {
  it('lists the root as the empty workspace path, with types and file sizes', async () => {
    await mkdir(join(workspace, 'src'))
    await writeFile(join(workspace, 'notes.txt'), 'hello', 'utf8')
    await writeFile(join(workspace, '.hidden'), '', 'utf8')
    const listing = await list('.')
    expect(listing.path).toBe('')
    expect(listing.total).toBe(3)
    expect(listing.entries).toEqual([
      { name: 'src', type: 'directory' },
      { name: '.hidden', type: 'file', size: 0 },
      { name: 'notes.txt', type: 'file', size: 5 },
    ])
  })

  it('accepts the absolute workspace root and reports the same empty path', async () => {
    const listing = await list(workspace)
    expect(listing.path).toBe('')
    expect(listing.entries).toEqual([])
  })

  it('reports a nested directory as its `/`-joined path relative to the root, decoded', async () => {
    await mkdir(join(workspace, 'src', 'my dir', '子目录'), { recursive: true })
    await writeFile(join(workspace, 'src', 'my dir', '子目录', 'a.ts'), '', 'utf8')
    const listing = await list('src/my dir/子目录')
    expect(listing.path).toBe('src/my dir/子目录')
    expect(listing.entries.map(entry => entry.name)).toEqual(['a.ts'])
  })

  it('reports a symlink child as what it points to, and a dangling one as other', async () => {
    await writeFile(join(workspace, 'real.txt'), 'x', 'utf8')
    await mkdir(join(workspace, 'dir'))
    await symlink(join(workspace, 'real.txt'), join(workspace, 'to-file'))
    await symlink(join(workspace, 'dir'), join(workspace, 'to-dir'))
    await symlink(join(workspace, 'missing'), join(workspace, 'dangling'))
    const listing = await list('.')
    expect(listing.entries).toEqual([
      { name: 'dir', type: 'directory' },
      { name: 'to-dir', type: 'directory', link: { target: join(workspace, 'dir') } },
      { name: 'dangling', type: 'other', link: { target: join(workspace, 'missing') } },
      { name: 'real.txt', type: 'file', size: 1 },
      { name: 'to-file', type: 'file', link: { target: join(workspace, 'real.txt') } },
    ])
  })

  it('lists a directory link whose target is inside the workspace', async () => {
    await mkdir(join(workspace, 'real-dir'))
    await writeFile(join(workspace, 'real-dir', 'child.txt'), 'x', 'utf8')
    await directoryLink(join(workspace, 'real-dir'), join(workspace, 'dir-link'))
    const listing = await list('dir-link')
    expect(listing.path).toBe('real-dir')
    expect(listing.entries).toEqual([{ name: 'child.txt', type: 'file', size: 1 }])
  })

  it('lists a directory link that resolves outside the workspace, and the directories below it, by the requested path', async () => {
    await mkdir(join(outside, 'nested'))
    await writeFile(join(outside, 'nested', 'child.txt'), 'x', 'utf8')
    await directoryLink(outside, join(workspace, 'escape'))
    const link = await list('escape')
    expect(link).toEqual({ path: 'escape', entries: [{ name: 'nested', type: 'directory' }], total: 1 })
    const nested = await list(join(workspace, 'escape', 'nested'))
    expect(nested).toEqual({ path: 'escape/nested', entries: [{ name: 'child.txt', type: 'file', size: 1 }], total: 1 })
  })

  it('lists a link cycle outside the workspace level by level until the platform refuses the path', async () => {
    await directoryLink(outside, join(workspace, 'escape'))
    await directoryLink(outside, join(outside, 'again'))
    const listing = await list('escape/again/again')
    expect(listing).toEqual({ path: 'escape/again/again', entries: [{ name: 'again', type: 'directory', link: { target: outside, isLoop: true } }], total: 1 })
    // The link is told to be a loop and still lists when asked: the platform's limit on links in one path ends the descent.
    const descend = async (path: string, depth: number): Promise<{ depth: number; refusal: unknown }> => {
      const refusal = await list(path).then(() => undefined, (error: unknown) => error)
      return refusal !== undefined || depth === 128 ? { depth, refusal } : descend(`${path}/again`, depth + 1)
    }
    const end = await descend('escape/again', 1)
    expect(end.refusal).toBeInstanceOf(Error)
    expect(end.depth).toBeGreaterThan(2)
  })

  it('names a workspace directory by its resolved position when a link outside the workspace leads back to it', async () => {
    await mkdir(join(workspace, 'src'))
    await directoryLink(outside, join(workspace, 'escape'))
    await directoryLink(join(workspace, 'src'), join(outside, 'back'))
    const listing = await list('escape/back')
    expect(listing).toEqual({ path: 'src', entries: [], total: 0 })
  })
})

describe('workspaceFiles.list — what it tells of an entry', () => {
  it('tells when it changed, a link and where it leads, what may not be changed, and a run of only directories', async () => {
    await mkdir(join(workspace, 'java', 'com', 'acme'), { recursive: true })
    await writeFile(join(workspace, 'java', 'com', 'acme', 'A.java'), '')
    // What the system leaves behind does not end the run, and a second child does.
    await writeFile(join(workspace, 'java', '.DS_Store'), '')
    await mkdir(join(workspace, 'two', 'a'), { recursive: true })
    await mkdir(join(workspace, 'two', 'b'))
    await writeFile(join(workspace, 'fixed.txt'), 'x')
    await chmod(join(workspace, 'fixed.txt'), 0o444)
    await utimes(join(workspace, 'fixed.txt'), 1000, 1000)
    await directoryLink(workspace, join(workspace, 'two', 'a', 'up'))
    const pages = await pagesOf(harness.endpoint().list(harness.scope, '.', DEFAULT_DIRECTORY_ORDER, signal()))
    const entries = new Map(pages.flatMap(page => page.entries).map(entry => [entry.name, entry]))
    expect(entries.get('java')?.onlyDirectories).toEqual(['com', 'acme'])
    expect(entries.get('two')).not.toHaveProperty('onlyDirectories')
    expect(entries.get('fixed.txt')).toMatchObject({ modifiedMs: 1_000_000, size: 1, ...process.platform === 'win32' ? {} : { isReadOnly: true } })
    expect(entries.get('java')).not.toHaveProperty('isReadOnly')
    expect((await list('two/a')).entries).toEqual([{ name: 'up', type: 'directory', link: { target: workspace, isLoop: true } }])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says that a directory may not be read', async () => {
    await mkdir(join(workspace, 'closed'))
    await chmod(join(workspace, 'closed'), 0)
    try {
      expect(await failureOf(list('closed'))).toEqual({ code: 'workspace-file/no-permission', details: { path: 'closed' } })
      expect((await list('.')).entries).toEqual([{ name: 'closed', type: 'directory', isReadOnly: true }])
    } finally {
      await chmod(join(workspace, 'closed'), 0o755)
    }
  })
})

describe('workspaceFiles.list — pages', () => {
  it('gives a first page of 200 and the rest by the thousand, in one order from end to end', async () => {
    const count = 2300
    const names = Array.from({ length: count }, (_, index) => `f${index}`)
    await Promise.all(names.map(name => writeFile(join(workspace, name), '')))
    const pages = await pagesOf(harness.endpoint().list(harness.scope, '.', DEFAULT_DIRECTORY_ORDER, signal()))
    expect(pages.map(page => [page.entries.length, page.total, page.isLast])).toEqual([
      [200, count, false], [1000, count, false], [1000, count, false], [100, count, true],
    ])
    expect(pages.flatMap(page => page.entries).map(entry => entry.name)).toEqual(names)
    const reversed = await listAll(harness.endpoint(), harness.scope, '.', { ...DEFAULT_DIRECTORY_ORDER, isReversed: true })
    expect(reversed.entries.map(entry => entry.name)).toEqual(names.toReversed())
  })

  it('looks at no entry before its page, and stops with its caller', async () => {
    const names = Array.from({ length: 500 }, (_, index) => `f${index}`)
    const looked: number[] = []
    const fs = {
      scanDir: () => Promise.resolve(names.map(name => ({ name, type: 'file' as const }))),
      describeEntries: (_target: unknown, asked: readonly string[]) => {
        looked.push(asked.length)
        return Promise.resolve(asked.map(name => ({ name, type: 'file' as const })))
      },
    }
    const controller = new AbortController()
    const pages = listInPages(fs as never, {} as never, DEFAULT_DIRECTORY_ORDER, controller.signal)[Symbol.asyncIterator]()
    await pages.next()
    expect(looked).toEqual([200])
    controller.abort()
    await expect(pages.next()).rejects.toThrow()
    expect(looked).toEqual([200])
  })

  it('leaves out an entry that went after the names were read', async () => {
    const fs = {
      scanDir: () => Promise.resolve([{ name: 'gone', type: 'file' as const }, { name: 'here', type: 'file' as const }]),
      describeEntries: () => Promise.resolve([{ name: 'here', type: 'file' as const }]),
    }
    const pages = await pagesOf(listInPages(fs as never, {} as never, DEFAULT_DIRECTORY_ORDER, signal()))
    expect(pages).toEqual([{ entries: [{ name: 'here', type: 'file' }], total: 2, isLast: true }])
  })
})

describe('workspaceFiles.list — gates', () => {
  it('rejects an absolute directory outside the workspace', async () => {
    const failure = await failureOf(list(outside))
    expect(failure.code).toBe('workspace-file/outside-workspace')
  })

  it('rejects a traversal that climbs out of the workspace', async () => {
    const failure = await failureOf(list('..'))
    expect(failure.code).toBe('workspace-file/outside-workspace')
  })

  // Windows drops `link/..` from the written path before any link is followed, so there it names the workspace root.
  it.skipIf(process.platform === 'win32')('rejects a `..` segment after a directory link that resolves outside the workspace', async () => {
    await directoryLink(outside, join(workspace, 'escape'))
    for (const path of ['escape/..', `${workspace}/escape/..`]) {
      const failure = await failureOf(list(path))
      expect(failure).toEqual({ code: 'workspace-file/outside-workspace', details: { path } })
    }
  })

  it('rejects the home directory, which the backend expands from `~` without any link in the workspace', async () => {
    for (const path of ['~', '~/']) {
      const failure = await failureOf(list(path))
      expect(failure).toEqual({ code: 'workspace-file/outside-workspace', details: { path } })
    }
  })

  it('rejects a directory link whose target is gone', async () => {
    await mkdir(join(workspace, 'vanishing'))
    await directoryLink(join(workspace, 'vanishing'), join(workspace, 'dangling'))
    await rm(join(workspace, 'vanishing'), { recursive: true })
    const failure = await failureOf(list('dangling'))
    expect(failure.code).toBe('workspace-file/not-directory')
    expect(failure.details).toMatchObject({ path: 'dangling', kind: 'symlink' })
  })

  it('rejects a file, which has no children to list', async () => {
    await writeFile(join(workspace, 'notes.txt'), 'hello', 'utf8')
    const failure = await failureOf(list('notes.txt'))
    expect(failure.code).toBe('workspace-file/not-directory')
    expect(failure.details).toMatchObject({ path: 'notes.txt', kind: 'file' })
  })

  it('reports a missing path as not found', async () => {
    const failure = await failureOf(list('nope'))
    expect(failure.code).toBe('workspace-file/not-found')
  })

  it('refuses an empty path as a bad request', async () => {
    const failure = await failureOf(list(''))
    expect(failure.code).toBe('gateway/bad-request')
  })
})
