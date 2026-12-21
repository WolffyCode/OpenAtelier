/** The Git states of a directory, over real repositories in temporary folders, and how little is looked at for a change. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { GitRunner } from '@deepseek-ai/dsh-workspace-changes/git'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readStatus } from '../src/host/git-output.ts'
import { followGit, watchFolder } from '../src/host/git-states.ts'
import type { GitFrame } from '../src/types.ts'

const TIMEOUT = 30_000

let root: string
let ctx: Context
let git: GitRunner
let stop: AbortController

function run(...args: string[]): void {
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'ignore' })
}
function write(path: string, text = path): void {
  mkdirSync(join(root, path, '..'), { recursive: true })
  writeFileSync(join(root, path), text)
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-git-')))
  ctx = new Context()
  await ctx.plugin(LocalSubprocessRuntime)
  git = new GitRunner(ctx.subprocess, await ctx.subprocess.resolveExecutable('git'), { timeoutMs: 20_000, outputMaxBytes: 1024 * 1024 })
  stop = new AbortController()
})

afterEach(async () => {
  stop.abort()
  await ctx.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
})

/** What a follower was told, as the browser keeps it, and what Git was asked. */
function follow(directory = root) {
  const asked = vi.spyOn(git, 'run')
  const frames = followGit(directory, { runner: () => Promise.resolve(git), watchFolder, report: (error) => { throw error } }, stop.signal)
  const known = new Map<string, string>()
  const next = async (): Promise<GitFrame['type'] | undefined> => {
    const { value: frame } = await frames.next() as { readonly value: GitFrame | undefined }
    if (frame === undefined) return undefined
    if (frame.type !== 'some') known.clear()
    else for (const path of known.keys()) if (frame.paths.some(each => path === each || path.startsWith(`${each}/`))) known.delete(path)
    if (frame.type !== 'none') for (const [path, state] of frame.entries) known.set(path, state)
    return frame.type
  }
  return { next, known, statuses: () => asked.mock.calls.map(([args]) => args.slice(args.indexOf('--') + 1)).filter(paths => paths.length > 0 && !paths.includes('--show-prefix')) }
}

describe('following a repository', () => {
  beforeEach(() => {
    run('init', '-q')
    write('.gitignore', 'node_modules/\n*.log\n')
    for (const path of ['src/a.ts', 'src/b.ts', 'src/old name.ts', 'gone.ts']) write(path)
    run('add', '.')
    run('commit', '-qm', 'first')
  })

  it('tells every state, a new or an ignored folder as one', { timeout: TIMEOUT }, async () => {
    write('src/a.ts', 'changed')
    run('mv', 'src/old name.ts', 'src/new name.ts')
    rmSync(join(root, 'gone.ts'))
    write('src/staged.ts')
    run('add', 'src/staged.ts')
    write('new/deep/x.ts')
    write('node_modules/x/index.js')
    write('src/x.log')
    const it = follow()
    expect(await it.next()).toBe('all')
    expect(Object.fromEntries(it.known)).toEqual({
      'src/a.ts': 'modified', 'src/new name.ts': 'renamed', 'gone.ts': 'deleted', 'src/staged.ts': 'added', 'new': 'untracked',
      'node_modules': 'ignored', 'src/x.log': 'ignored',
    })
  })

  it('looks only at what changed, and at everything once the repository did', { timeout: TIMEOUT }, async () => {
    write('new/x.ts')
    const it = follow()
    await it.next()
    write('src/a.ts', 'changed')
    expect(await it.next()).toBe('some')
    expect(Object.fromEntries(it.known)).toEqual({ 'src/a.ts': 'modified', 'new': 'untracked' })
    expect(it.statuses().at(-1)?.every(path => path.startsWith('src'))).toBe(true)
    // Written back, it is as it was.
    write('src/a.ts')
    expect(await it.next()).toBe('some')
    expect(Object.fromEntries(it.known)).toEqual({ new: 'untracked' })
    run('add', '.')
    expect(await it.next()).toBe('all')
    expect(Object.fromEntries(it.known)).toEqual({ 'new/x.ts': 'added' })
    expect(it.statuses().at(-1)).toEqual(['.'])
  })

  it('asks nothing for what changes in an ignored folder', { timeout: TIMEOUT }, async () => {
    write('node_modules/x/index.js')
    const it = follow()
    await it.next()
    const before = it.statuses().length
    const waiting = it.next()
    for (let at = 0; at < 5; at += 1) write(`node_modules/x/${String(at)}.js`)
    await new Promise((resolve) => { setTimeout(resolve, 1500) })
    expect(it.statuses().length).toBe(before)
    write('src/b.ts', 'changed')
    expect(await waiting).toBe('some')
  })

  it('tells a directory below the top by its own paths, and one that is ignored whole', { timeout: TIMEOUT }, async () => {
    write('src/a.ts', 'changed')
    write('src/lib/new.ts')
    write('node_modules/x/index.js')
    const inside = follow(join(root, 'src'))
    await inside.next()
    expect(Object.fromEntries(inside.known)).toEqual({ 'a.ts': 'modified', 'lib': 'untracked' })
    const ignored = follow(join(root, 'node_modules/x'))
    await ignored.next()
    expect(Object.fromEntries(ignored.known)).toEqual({ '': 'ignored' })
  })
})

it('tells of a directory that is no repository, and follows it once it is one', { timeout: TIMEOUT }, async () => {
  write('a.ts')
  const it = follow()
  expect(await it.next()).toBe('none')
  const waiting = it.next()
  run('init', '-q')
  expect(await waiting).toBe('all')
  expect(Object.fromEntries(it.known)).toEqual({ 'a.ts': 'untracked' })
})

it('tells of nothing without Git, and for a directory that is gone', async () => {
  const told = async (directory: string, runner: GitRunner | null): Promise<readonly unknown[]> => {
    const ending = new AbortController()
    const ports = { runner: () => Promise.resolve(runner), watchFolder, report: (error: unknown) => { throw error } }
    const frames = followGit(directory, ports, ending.signal)
    const first = await frames.next()
    const last = frames.next()
    ending.abort()
    const { done } = await last
    const told: unknown = first.value
    return [told, done]
  }
  expect(await told(root, null)).toEqual([{ type: 'none' }, true])
  expect(await told(join(root, 'gone'), git)).toEqual([{ type: 'none' }, true])
})

it('reads a conflict, and what is left of an output whose beginning is lost', () => {
  const conflict = `u UU N... 100644 100644 100644 100644 ${'a '.repeat(3)}with space.ts`
  expect(readStatus(`lost half\0${conflict}\0? new/\0`, '')).toEqual([['with space.ts', 'conflict'], ['new', 'untracked']])
})
