/** Process failures, budgets and lossless literal path filters over real ripgrep. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmod, mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { mountSearchSubprocess, wholeSearch } from './search-harness.ts'
import type { SubprocessHandle, SubprocessOutcome } from '@deepseek-ai/dsh-subprocess'
import { PathExclusions, rulePathsIn } from '../src/excluded-paths.ts'
import { WorkspaceFiles, type Config, type WorkspaceFileSearchRequest } from '../src/index.ts'
import { failureOf, listAll, openWorkspace, signal, type Caps, type Harness } from './harness.ts'

let harness: Harness
beforeEach(async () => {
  harness = await openWorkspace('dsh-workspace-search-rg-')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await harness.ctx.fiber.dispose()
  await harness.dispose()
})
async function files(...paths: string[]): Promise<void> {
  for (const path of paths) {
    const absolute = join(harness.workspace, path)
    await mkdir(dirname(absolute), { recursive: true })
    await writeFile(absolute, '')
  }
}
const request = (query: string, options: Partial<WorkspaceFileSearchRequest> = {}): WorkspaceFileSearchRequest => ({
  query, includeHidden: true, respectGitignore: false, excludedPaths: [], ...options,
})
const search = (query: string, caps?: Caps, options?: Partial<WorkspaceFileSearchRequest>, abort = signal()) =>
  wholeSearch(harness.endpoint(caps).search(harness.scope, request(query, options), abort))
/** What a search says that neither left nor missed anything. */
const WHOLE = { truncated: false, isCut: false, incomplete: false }

describe('ripgrep-backed workspace discovery', () => {
  beforeEach(async () => { await mountSearchSubprocess(harness) })

  it('returns the shallowest when more match as well as each other than the cap lets through', async () => {
    await files('a-match/deep-match/file-match', 'z-match', 'b-match')
    expect(await search('match', { search: { maxResults: 3 } })).toEqual({ matches: [
      { path: 'a-match', type: 'directory' }, { path: 'b-match', type: 'file' }, { path: 'z-match', type: 'file' },
    ], best: 'a-match', total: 5, ...WHOLE, truncated: true })
  })

  it('tells the best name when it finds files by name, and what of each matched', async () => {
    await files('src/my-app.ts', 'src/app.ts', 'src/FilePickerMenu.tsx')
    expect(await search('app', undefined, { isByName: true })).toEqual({ matches: [
      { path: 'src/app.ts', type: 'file', ranges: [[0, 3]] }, { path: 'src/my-app.ts', type: 'file', ranges: [[3, 6]] },
    ], best: 'src/app.ts', total: 2, ...WHOLE })
    expect((await search('fpm', undefined, { isByName: true })).matches.map(match => match.path)).toEqual(['src/FilePickerMenu.tsx'])
  })

  it('puts the letters of a query typed in a row to one listing, which is there before the first', async () => {
    await files('app.ts', 'art.ts')
    const spawn = vi.spyOn(harness.ctx.subprocess, 'spawn')
    const endpoint = harness.endpoint()
    const open = new AbortController()
    const { query: _query, ...filters } = request('')
    const whole = endpoint.searchListing(harness.scope, filters, open.signal)[Symbol.asyncIterator]()
    expect((await whole.next()).value).toMatchObject({ listed: 2 })
    expect((await search('ap', undefined, { isByName: true })).matches.map(match => match.path)).toEqual(['app.ts'])
    expect((await search('ar', undefined, { isByName: true })).matches.map(match => match.path)).toEqual(['art.ts'])
    // One rule more only leaves more of the same listing out.
    expect((await search('a', undefined, { excludedPaths: ['app.ts'] })).matches.map(match => match.path)).toEqual(['art.ts'])
    expect(spawn).toHaveBeenCalledTimes(1)
    open.abort(new Error('closed'))
    await expect(whole.next()).rejects.toThrow('closed')
  })

  it('does not list again for folders with nothing in them and links', async () => {
    await files('app.ts')
    const changed: ((path: string | undefined) => void)[] = []
    vi.spyOn(harness.ctx.fs, 'watchTree').mockImplementation((_target, observer) => {
      changed.push((path) => { observer.changed(path) })
      return Promise.resolve(() => Promise.resolve())
    })
    const spawn = vi.spyOn(harness.ctx.subprocess, 'spawn')
    const open = new AbortController()
    const { query: _query, ...filters } = request('')
    const endpoint = harness.endpoint({ search: { relistGapMs: 0 } })
    const listings = endpoint.searchListing(harness.scope, filters, open.signal)[Symbol.asyncIterator]()
    expect((await listings.next()).value).toMatchObject({ listed: 1 })
    await mkdir(join(harness.workspace, 'empty'))
    await symlink(join(harness.workspace, 'app.ts'), join(harness.workspace, 'link'))
    for (const path of ['empty', 'link']) changed[0]?.(path)
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    expect(spawn).toHaveBeenCalledTimes(1)
    await files('empty/new.ts')
    changed[0]?.('empty')
    expect((await listings.next()).value).toMatchObject({ listed: 2 })
    open.abort(new Error('closed'))
    await expect(listings.next()).rejects.toThrow('closed')
  })

  it('does not truncate at exactly the result cap', async () => {
    await files('a1', 'a2')
    expect(await search('a', { search: { maxResults: 2 } })).toMatchObject(WHOLE)
  })

  it.each([2, 3])('lists once, and says so when %s files exceed the two-file cap', async (total) => {
    await files(...Array.from({ length: total }, (_, i) => `a${i}`))
    const original = harness.ctx.subprocess.spawn.bind(harness.ctx.subprocess)
    const waitForExit = vi.fn()
    const spawn = vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation((spec) => {
      const handle = original(spec)
      return { ...handle, waitForExit: async () => { waitForExit(); return handle.waitForExit() } }
    })
    expect(await search('a', { search: { maxEntries: 2 } })).toMatchObject({ total: 2, ...WHOLE, isCut: total > 2 })
    expect(spawn).toHaveBeenCalledOnce()
    expect(waitForExit).toHaveBeenCalledOnce()
  })

  it('lists with native hidden/ignore switches, lossless separators and no ambient config', async () => {
    const spawn = vi.spyOn(harness.ctx.subprocess, 'spawn')
    await search('absent')
    expect(spawn).toHaveBeenCalledOnce()
    expect(spawn.mock.calls[0]?.[0]).toMatchObject({ cwd: await realpath(harness.workspace), graceMs: 3000 })
    expect(spawn.mock.calls[0]?.[0].argv).toEqual(expect.arrayContaining([
      '--no-config', '--files', '--null', '--path-separator=/', '--hidden', '--no-ignore',
    ]))
    expect(spawn.mock.calls[0]?.[0].argv[1]).toBe('--no-config')
  })

  it.each(['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'])('excludes %s internals even with hidden and ignored files enabled', async (vcs) => {
    await files(`${vcs}/a.txt`, `sub/${vcs}/a.txt`, 'a.txt')
    expect((await search('a.txt')).matches).toEqual([{ path: 'a.txt', type: 'file' }])
    expect((await search(vcs)).matches).toEqual([])
  })

  it.each(['[x]', '{x,y}', '!x'])('quotes the portable glob metacharacters in %s literally', async (name) => {
    await files(`${name}/target`, `sub/${name}/target`, 'x/target', 'y/target')
    expect((await search('target', undefined, { excludedPaths: [name] })).matches.map(m => m.path)).toEqual(['x/target', 'y/target'])
    expect((await search('target', undefined, { excludedPaths: [`sub/${name}`] })).matches.map(m => m.path)).toEqual([`${name}/target`, 'x/target', 'y/target'].sort())
  })

  it.skipIf(process.platform === 'win32')('quotes question mark and backslash names, takes a star for any characters, and preserves embedded newlines', async () => {
    // Windows does not permit these literal filename characters.
    await files('b*/target', 'a?/target', 'a\\b/target', 'ax/target', 'new\nline/target')
    expect((await search('target', undefined, { excludedPaths: ['b*', 'a?', 'a\\b'] })).matches.map(m => m.path)).toEqual(['ax/target', 'new\nline/target'])
  })

  it.each([
    'dist', '/dist', '/*.log', 'src/dist', '/src/dist', 'src/**', '**/dist', 'src/**/f.js', 'src/a**b', 'src/**b/f.js', '***/dist', 'src/*/f.js',
  ])('leaves out the same by %s whether files are listed with the rule or looked through with it', async (rule) => {
    const paths = ['f.log', 'dist/f.js', 'src/dist/f.js', 'src/dist/deep/f.js', 'src/f.js', 'src/f.log', 'src/ab/f.js', 'src/a/b/f.js', 'src/axb/f.js']
    await files(...paths)
    const excludedPaths = rulePathsIn(rule)
    const exclusions = new PathExclusions(excludedPaths)
    const listed = (await search('f', undefined, { excludedPaths })).matches.filter(match => match.type === 'file').map(match => match.path)
    expect(listed.toSorted()).toEqual(paths.filter(path => !exclusions.excludesWithin(path)).toSorted())
    expect(listed.length).toBeLessThan(paths.length)
  })

  it('does not return empty directories or directory links inside/outside the root', async () => {
    await files('real/target')
    await mkdir(join(harness.workspace, 'empty'))
    await writeFile(join(harness.outside, 'outside-target'), '')
    await symlink(join(harness.workspace, 'real'), join(harness.workspace, 'linked'), 'junction')
    await symlink(harness.outside, join(harness.workspace, 'outside-link'), 'junction')
    expect((await search('link')).matches).toEqual([])
    expect((await search('empty')).matches).toEqual([])
    expect((await search('target')).matches).toEqual([{ path: 'real/target', type: 'file' }])
  })

  it.skipIf(process.platform === 'win32')('omits regular and broken file symlinks', async () => {
    // File symlinks on Windows require privileges absent from some test hosts.
    await files('target')
    await symlink(join(harness.workspace, 'target'), join(harness.workspace, 'file-link'))
    await symlink(join(harness.workspace, 'missing'), join(harness.workspace, 'broken-link'))
    expect((await search('link')).matches).toEqual([])
  })

  it('finishes over directory links that form cycles, and returns nothing below a link', async () => {
    const kind = process.platform === 'win32' ? 'junction' : 'dir'
    await files('needle.txt', 'src/needle.ts')
    await writeFile(join(harness.outside, 'needle-outside.txt'), '')
    await symlink(harness.workspace, join(harness.workspace, 'src', 'loop'), kind)
    await symlink(harness.outside, join(harness.workspace, 'escape'), kind)
    await symlink(harness.outside, join(harness.outside, 'again'), kind)
    expect(await search('needle')).toEqual({ matches: [
      { path: 'needle.txt', type: 'file' }, { path: 'src/needle.ts', type: 'file' },
    ], best: 'needle.txt', total: 2, ...WHOLE })
  })

  it('keeps git ignore repository detection and does not interpret core.ignorecase', async () => {
    await files('SECRET.txt')
    await writeFile(join(harness.workspace, '.gitignore'), 'SECRET.txt\n')
    expect((await search('secret', undefined, { respectGitignore: true })).matches).toHaveLength(1)
    await mkdir(join(harness.workspace, '.git'))
    expect((await search('secret', undefined, { respectGitignore: true })).matches).toEqual([])
    await writeFile(join(harness.workspace, '.gitignore'), 'secret.txt\n')
    await writeFile(join(harness.workspace, '.git', 'config'), '[core]\nignorecase = true\n')
    expect((await search('secret', undefined, { respectGitignore: true })).matches).toHaveLength(1)
  })

  it('honors the private home global Git exclude file', async () => {
    const home = join(harness.outside, 'home')
    await mkdir(join(harness.workspace, '.git'))
    await writeFile(join(home, '.gitconfig'), '[core]\nexcludesFile = ~/.global-ignore\n')
    await writeFile(join(home, '.global-ignore'), 'global.txt\n')
    await files('global.txt', 'keep.txt')
    expect((await search('.txt', undefined, { respectGitignore: true })).matches).toEqual([{ path: 'keep.txt', type: 'file' }])
    expect((await search('global.txt')).matches).toEqual([{ path: 'global.txt', type: 'file' }])
  })

  it('honors parent .gitignore and .ignore without disabling native defaults', async () => {
    await mkdir(join(dirname(harness.workspace), '.git'))
    await writeFile(join(dirname(harness.workspace), '.gitignore'), 'parent.txt\n')
    await writeFile(join(harness.workspace, '.ignore'), 'dot.txt\n')
    await files('parent.txt', 'dot.txt', 'keep.txt')
    expect((await search('.txt', undefined, { respectGitignore: true })).matches).toEqual([{ path: 'keep.txt', type: 'file' }])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('returns actual rg exit-2 partial results for an unreadable directory', async () => {
    // POSIX permissions cannot deny reads to root and have no Windows equivalent.
    await files('a.txt', 'blocked/a.txt')
    const blocked = join(harness.workspace, 'blocked')
    await chmod(blocked, 0)
    try {
      expect(await search('a.txt')).toEqual({ matches: [{ path: 'a.txt', type: 'file' }], best: 'a.txt', total: 1, ...WHOLE, incomplete: true })
    } finally {
      await chmod(blocked, 0o700)
    }
  })

  it('reports synchronous and asynchronous launch failures with a stable Remote code', async () => {
    const spawn = vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation(() => { throw new Error('remote executable missing') })
    await expect(search('a')).rejects.toMatchObject({
      code: 'workspace-file/search-failed',
      message: expect.stringContaining('workspace file search: Error: remote executable missing;') as string,
    })
    spawn.mockRestore()
    const original = harness.ctx.subprocess.spawn.bind(harness.ctx.subprocess)
    vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation(spec => original({ ...spec, argv: [join(harness.workspace, 'missing-rg')] }))
    expect((await failureOf(search('a'))).code).toBe('workspace-file/search-failed')
  })

  it.each([
    { exitCode: 2, signal: null }, { exitCode: 3, signal: null }, { exitCode: null, signal: 'SIGTERM' }, { exitCode: null, signal: null },
  ] satisfies SubprocessOutcome[])('classifies exit facts %j independently from retained paths', async (outcome) => {
    await files('a.txt')
    const original = harness.ctx.subprocess.spawn.bind(harness.ctx.subprocess)
    vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation((spec) => {
      const handle = original(spec)
      return { ...handle, done: handle.done.then(() => outcome) }
    })
    if (outcome.exitCode === 2) expect(await search('a')).toEqual({ matches: [{ path: 'a.txt', type: 'file' }], best: 'a.txt', total: 1, ...WHOLE, incomplete: true })
    else expect((await failureOf(search('a'))).code).toBe('workspace-file/search-failed')
  })

  it('includes the configured bounded stderr excerpt in execution failures', async () => {
    const original = harness.ctx.subprocess.spawn.bind(harness.ctx.subprocess)
    vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation((spec) => {
      const handle = original({ ...spec, argv: [...spec.argv, '--unknown-search-flag'] })
      return { ...handle, done: handle.done.then(() => ({ exitCode: 3, signal: null })) }
    })
    const pending = search('a', { search: { stderrMaxBytes: 65536 } })
    await expect(pending).rejects.toMatchObject({ code: 'workspace-file/search-failed' })
    await expect(pending).rejects.toThrow('unknown-search-flag')
  })

  it('preserves cancellation before start', async () => {
    const aborted = new AbortController()
    const reason = new Error('cancel search')
    aborted.abort(reason)
    await expect(search('a', undefined, undefined, aborted.signal)).rejects.toBe(reason)
  })

  it('ends rg when the search is given up while files are listed, and waits for it to be gone', async () => {
    await files('a0', 'a1')
    const active = new AbortController()
    const reason = new Error('cancel search')
    const original = harness.ctx.subprocess.spawn.bind(harness.ctx.subprocess)
    const gone = Promise.withResolvers<boolean>()
    vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation((spec) => {
      const handle = original(spec)
      handle.stdout!.once('data', () => { active.abort(reason) })
      return { ...handle, waitForExit: async () => {
        const isGone = await handle.waitForExit()
        gone.resolve(isGone)
        return isGone
      } }
    })
    await expect(search('a', undefined, undefined, active.signal)).rejects.toBe(reason)
    expect(await gone.promise).toBe(true)
  })

  it('enforces the configured deadline and waits for process cleanup', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const exited = vi.fn(async () => true)
      const hung = Promise.withResolvers<undefined>()
      vi.spyOn(harness.ctx.subprocess, 'spawn').mockImplementation((spec) => {
        const stdout = new PassThrough()
        let finish!: (outcome: SubprocessOutcome) => void
        const done = new Promise<SubprocessOutcome>((resolve) => { finish = resolve })
        const terminate = () => { stdout.end(); finish({ exitCode: null, signal: 'SIGTERM' }) }
        spec.signal!.addEventListener('abort', terminate, { once: true })
        hung.resolve(undefined)
        return { stdout, stdin: undefined, stderr: undefined, control: undefined,
          collected: {}, done, terminate, waitForExit: exited } satisfies SubprocessHandle
      })
      const pending = failureOf(search('a', { search: { timeoutMs: 1 } }))
      await hung.promise
      vi.advanceTimersByTime(1)
      expect((await pending).code).toBe('workspace-file/search-failed')
      expect(exited).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})

it('fails only search when subprocess is absent; reads and listings remain usable', async () => {
  await files('a.txt')
  expect((await failureOf(search('a'))).code).toBe('workspace-file/search-failed')
  expect((await listAll(harness.endpoint(), harness.scope, '.')).entries).toHaveLength(1)
  expect((await harness.endpoint().read(harness.scope, 'a.txt', {}, signal())).text).toBe('')
})

/** Parse loader input, which may omit any defaulted field, including the whole `search` group. */
const parseConfig = (input: object): Config => new WorkspaceFiles.Config(input as Config)

it('validates subprocess budgets and supplies defaults', () => {
  const defaults = new WorkspaceFiles.Config()
  expect(defaults.search).toMatchObject({ graceMs: 3000, timeoutMs: 120_000, stderrMaxBytes: 65536 })
  for (const name of ['graceMs', 'timeoutMs', 'stderrMaxBytes']) {
    expect(() => parseConfig({ search: { ...defaults.search, [name]: 0 } })).toThrow()
    expect(() => parseConfig({ search: { ...defaults.search, [name]: 1.5 } })).toThrow()
  }
  expect(() => parseConfig({ search: { ...defaults.search, timeoutMs: 2147483648 } })).toThrow()
})

const SEARCH_DEFAULTS = {
  maxResults: 50_000, maxEntries: 1_000_000, graceMs: 3000, timeoutMs: 120_000, stderrMaxBytes: 65_536,
  keptMs: 30_000, relistGapMs: 5000, recheckMs: 60_000,
}

it('fills every search default when the search group is omitted', () => {
  expect(parseConfig({ maxEntries: 7 })).toEqual({
    maxBytes: 2 * 1024 * 1024,
    maxFileBytes: 32 * 1024 * 1024,
    maxLines: 5000,
    maxEntries: 7,
    search: SEARCH_DEFAULTS,
  })
})

it('fills the remaining search defaults when the search group is partial', () => {
  expect(parseConfig({ search: { maxResults: 3, timeoutMs: 10 } }).search)
    .toEqual({ ...SEARCH_DEFAULTS, maxResults: 3, timeoutMs: 10 })
})
