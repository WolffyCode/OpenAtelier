/** The Git states of a directory, over real repositories in temporary folders, and how little is looked at for a change. */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { GitRunner } from '@deepseek-ai/dsh-workspace-changes/git'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readStatus } from '../src/host/git-output.ts'
import { followGit, watchFolder, type WatchFolder } from '../src/host/git-states.ts'
import { TemporaryRepository, TIMEOUT } from './support/temporary-repository.ts'

let files: TemporaryRepository
let root: string

beforeEach(async () => {
  files = await new TemporaryRepository().start()
  root = files.root
})

afterEach(async () => { await files.dispose() })

describe('following a repository', () => {
  beforeEach(() => {
    files.run('init', '-q')
    files.write('.gitignore', 'node_modules/\n*.log\n')
    for (const path of ['src/a.ts', 'src/b.ts', 'src/old name.ts', 'gone.ts']) files.write(path)
    files.run('add', '.')
    files.run('commit', '-qm', 'first')
  })

  it('tells every state, a new or an ignored folder as one', { timeout: TIMEOUT }, async () => {
    files.write('src/a.ts', 'changed')
    files.run('mv', 'src/old name.ts', 'src/new name.ts')
    rmSync(join(root, 'gone.ts'))
    files.write('src/staged.ts')
    files.run('add', 'src/staged.ts')
    files.write('new/deep/x.ts')
    files.write('node_modules/x/index.js')
    files.write('src/x.log')
    const it = files.follow()
    expect(await it.next()).toBe('all')
    expect(Object.fromEntries(it.known)).toEqual({
      'src/a.ts': 'modified', 'src/new name.ts': 'renamed', 'gone.ts': 'deleted', 'src/staged.ts': 'added', 'new': 'untracked',
      'node_modules': 'ignored', 'src/x.log': 'ignored',
    })
  })

  it('looks only at what changed, and at everything once the repository did', { timeout: TIMEOUT }, async () => {
    files.write('new/x.ts')
    const it = files.follow()
    await it.next()
    files.write('src/a.ts', 'changed')
    expect(await it.next()).toBe('some')
    expect(Object.fromEntries(it.known)).toEqual({ 'src/a.ts': 'modified', 'new': 'untracked' })
    expect(it.statuses().at(-1)?.every(path => path.startsWith('src'))).toBe(true)
    // Written back, it is as it was.
    files.write('src/a.ts')
    expect(await it.next()).toBe('some')
    expect(Object.fromEntries(it.known)).toEqual({ new: 'untracked' })
    files.run('add', '.')
    expect(await it.next()).toBe('all')
    expect(Object.fromEntries(it.known)).toEqual({ 'new/x.ts': 'added' })
    expect(it.statuses().at(-1)).toEqual(['.'])
  })

  it('asks nothing for what changes in an ignored folder', { timeout: TIMEOUT }, async () => {
    files.write('node_modules/x/index.js')
    const it = files.follow()
    await it.next()
    // Changes are told in their order: with this one, all that was made before is told and looked at.
    files.write('src/a.ts', 'changed')
    expect(await it.next()).toBe('some')
    const before = it.statuses().length
    for (let at = 0; at < 5; at += 1) files.write(`node_modules/x/${String(at)}.js`)
    files.write('src/b.ts', 'changed')
    expect(await it.next()).toBe('some')
    expect(it.known.get('src/b.ts')).toBe('modified')
    expect(it.statuses().slice(before).flat().filter(path => !path.startsWith('src'))).toEqual([])
  })

  it('asks nothing for an ignored folder that changed before Git first said that it is ignored', { timeout: TIMEOUT }, async () => {
    files.write('node_modules/x/index.js')
    const ending = new AbortController()
    let tell: (path: string) => void = () => {}
    const early: WatchFolder = (folder, _isDeep, changed) => {
      if (folder !== root) return () => {}
      tell = changed
      changed('node_modules/x/index.js')
      return () => {}
    }
    const ports = { runner: () => Promise.resolve(files.git), watchFolder: early, report: (error: unknown) => { throw error } }
    const frames = followGit(root, ports, ending.signal)
    expect((await frames.next()).value).toMatchObject({ type: 'all', entries: [['node_modules', 'ignored']] })
    files.write('src/a.ts', 'changed')
    tell('src/a.ts')
    expect((await frames.next()).value).toEqual({ type: 'some', paths: ['src/a.ts'], entries: [['src/a.ts', 'modified']] })
    ending.abort()
  })

  it('tells a directory below the top by its own paths, and one that is ignored whole', { timeout: TIMEOUT }, async () => {
    files.write('src/a.ts', 'changed')
    files.write('src/lib/new.ts')
    files.write('node_modules/x/index.js')
    const inside = files.follow(join(root, 'src'))
    await inside.next()
    expect(Object.fromEntries(inside.known)).toEqual({ 'a.ts': 'modified', 'lib': 'untracked' })
    const ignored = files.follow(join(root, 'node_modules/x'))
    await ignored.next()
    expect(Object.fromEntries(ignored.known)).toEqual({ '': 'ignored' })
  })
})

it('tells of a directory that is no repository, and follows it once it is one', { timeout: TIMEOUT }, async () => {
  files.write('a.ts')
  const it = files.follow()
  expect(await it.next()).toBe('none')
  const waiting = it.next()
  files.run('init', '-q')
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
  expect(await told(join(root, 'gone'), files.git)).toEqual([{ type: 'none' }, true])
})

it('reads a conflict, and what is left of an output whose beginning is lost', () => {
  const conflict = `u UU N... 100644 100644 100644 100644 ${'a '.repeat(3)}with space.ts`
  expect(readStatus(`lost half\0${conflict}\0? new/\0`, '')).toEqual([['with space.ts', 'conflict'], ['new', 'untracked']])
})
