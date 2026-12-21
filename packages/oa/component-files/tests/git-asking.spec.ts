/** What following a directory never has Git do: run a program its repository names, fetch, or fail over and over. */
import { chmodSync, existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TemporaryRepository, TIMEOUT } from './support/temporary-repository.ts'

let files: TemporaryRepository
let root: string

beforeEach(async () => {
  files = await new TemporaryRepository().start()
  root = files.root
})

afterEach(async () => { await files.dispose() })

describe('a repository nobody vouches for', () => {
  /** What the programs a repository names leave when they run. */
  const ran = (): string => existsSync(join(root, 'ran')) ? readFileSync(join(root, 'ran'), 'utf8') : ''
  /** A program that says it ran. @returns its path. */
  function program(name: string, does: string): string {
    const path = join(root, name)
    writeFileSync(path, `#!/bin/sh\necho ${name} >> '${join(root, 'ran')}'\n${does}\n`)
    chmodSync(path, 0o755)
    return path
  }
  /** Git compares a file whose time is another than it remembers. */
  function touch(path: string): void {
    utimesSync(join(root, path), new Date(0), new Date(0))
  }

  beforeEach(() => {
    files.run('init', '-q')
    files.write('.gitignore', '/ran\n/clean\n/process\n/monitor\n/fetch\n/origin/\n/partial/\n')
    files.write('a.txt')
    // A `=` in the name is where a setting given as an argument would be cut.
    files.write('.gitattributes', '*.txt filter=x=y\n')
    files.run('add', '.')
    files.run('commit', '-qm', 'first')
    touch('a.txt')
  })

  it.each(['local', 'included', 'worktree'])('runs none of the programs of its %s configuration', { timeout: TIMEOUT }, async (where) => {
    const settings = [
      ['filter.x=y.clean', program('clean', 'cat')], ['filter.x=y.process', program('process', 'exit 1')], ['filter.x=y.required', 'true'],
      ['core.fsmonitor', program('monitor', 'exit 1')],
    ] as const
    if (where === 'included') files.run('config', 'include.path', 'more')
    if (where === 'worktree') files.run('config', 'extensions.worktreeConfig', 'true')
    const place = { local: ['--local'], included: ['--file', '.git/more'], worktree: ['--worktree'] }[where] ?? []
    for (const [key, value] of settings) files.run('config', ...place, key, value)
    const it = files.follow()
    expect(await it.next()).toBe('all')
    expect(it.known.get('a.txt')).toBeUndefined()
    // What was written into the repository before is told again once the watches begin, and has Git look at everything.
    const waiting = it.next()
    await files.untilQuiet()
    files.write('a.txt', 'changed')
    await waiting
    const FRAMES_AT_MOST = 3
    for (let frame = 0; frame < FRAMES_AT_MOST && it.known.get('a.txt') === undefined; frame += 1) await it.next()
    expect(it.known.get('a.txt')).toBe('modified')
    expect(ran()).toBe('')
    // The same repository, asked as anybody would.
    files.write('a.txt')
    touch('a.txt')
    expect(() => { files.run('status') }).toThrow()
    expect(ran()).toContain('process')
  })

  it('fetches nothing a partial clone lacks, and tells a renamed item as a new one then', { timeout: TIMEOUT }, async () => {
    const lines = Array.from({ length: 200 }, (_, at) => String(at))
    files.write('origin/old.csv', lines.join('\n'))
    const inOrigin = (...args: string[]): void => { files.run('-C', 'origin', ...args) }
    inOrigin('init', '-q')
    inOrigin('config', 'uploadpack.allowFilter', 'true')
    inOrigin('config', 'uploadpack.allowAnySHA1InWant', 'true')
    inOrigin('add', '.')
    inOrigin('commit', '-qm', 'first')
    files.run('clone', '-q', '--filter=blob:none', '--no-checkout', `file://${root}/origin`, 'partial')
    files.run('-C', 'partial', 'config', 'remote.origin.uploadpack', program('fetch', 'exec git upload-pack "$@"'))
    files.run('-C', 'partial', 'read-tree', 'HEAD')
    files.run('-C', 'partial', 'update-index', '--force-remove', 'old.csv')
    files.write('partial/new.csv', [...lines, 'one more'].join('\n'))
    files.run('-C', 'partial', 'add', 'new.csv')
    expect(ran()).toBe('')
    const it = files.follow(join(root, 'partial'))
    expect(await it.next()).toBe('all')
    expect(Object.fromEntries(it.known)).toEqual({ 'new.csv': 'added', 'old.csv': 'deleted' })
    expect(ran()).toBe('')
    files.run('-C', 'partial', 'status')
    expect(ran()).toContain('fetch')
  })

  it('takes a folder that only looks like a repository for none', { timeout: TIMEOUT }, async () => {
    for (const folder of ['objects', 'refs']) files.write(`plain/bare/${folder}/x`)
    files.write('plain/bare/HEAD', 'ref: refs/heads/main\n')
    files.write('plain/bare/config', `[core]\n\tbare = false\n\tworktree = ..\n[filter "x=y"]\n\tclean = ${program('clean', 'cat')}\n`)
    const it = files.follow(join(root, 'plain/bare'))
    expect(await it.next()).toBe('none')
    expect(it.statuses()).toEqual([])
    expect(ran()).toBe('')
  })
})

describe('what Git cannot tell of', () => {
  it('asks nothing in the folder a repository is kept in, nor in a bare one', { timeout: TIMEOUT }, async () => {
    files.run('init', '-q')
    files.run('init', '-q', '--bare', 'bare.git')
    for (const folder of ['.git', 'bare.git']) {
      const it = files.follow(join(root, folder))
      expect(await it.next()).toBe('none')
      void it.next()
      await new Promise((resolve) => { setTimeout(resolve, 2500) })
      expect(it.statuses()).toEqual([])
    }
  })

  it('says so once Git fails, and rests long before it asks again', { timeout: TIMEOUT }, async () => {
    files.run('init', '-q')
    files.write('a.ts')
    files.run('add', '.')
    writeFileSync(join(root, '.git/index'), 'no index')
    const failures: unknown[] = []
    const it = files.follow(root, (error) => { failures.push(error) })
    expect(await it.next()).toBe('none')
    const asked = it.statuses().length
    void it.next()
    await new Promise((resolve) => { setTimeout(resolve, 4000) })
    expect(it.statuses()).toHaveLength(asked)
    expect(failures).toHaveLength(1)
  })
})

it('reads the repository of a folder whose name has a line break in it', { timeout: TIMEOUT }, async () => {
  files.write('two\nlines/a.ts')
  files.run('-C', 'two\nlines', 'init', '-q')
  const it = files.follow(join(root, 'two\nlines'))
  expect(await it.next()).toBe('all')
  files.run('-C', 'two\nlines', 'add', '.')
  expect(await it.next()).toBe('all')
  expect(Object.fromEntries(it.known)).toEqual({ 'a.ts': 'added' })
})
