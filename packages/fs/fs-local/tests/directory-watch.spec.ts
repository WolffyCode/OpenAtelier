/** Changes of a watched directory are told of even when watches of others begin and end around them. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { watchDirectory, watchDirectoryTree } from '../src/directory-watch.ts'

/** For each watch made, in order, whether it has ended. */
const { ends } = vi.hoisted(() => ({ ends: [] as boolean[] }))

vi.mock(import('node:fs'), async (importOriginal) => {
  const actual = await importOriginal()
  const followed = (...asked: Parameters<typeof actual.watch>) => {
    const watcher = actual.watch(...asked)
    const at = ends.push(false) - 1
    const close = watcher.close.bind(watcher)
    watcher.close = () => {
      ends[at] = true
      close()
    }
    return watcher
  }
  return { ...actual, watch: followed as typeof actual.watch }
})

/** How many of the watches made since one of them have ended. */
function endedSince(first: number): number {
  return ends.slice(first).filter(Boolean).length
}

// The watches of the test before end after it, which is news to every other.
beforeEach(async () => {
  await vi.waitFor(() => { expect(endedSince(0)).toBe(ends.length) }, { timeout: 9000 })
  await new Promise((resolve) => { setTimeout(resolve, 200) })
})

function directory(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-directory-watch-')))
  onTestFinished(() => { rmSync(path, { recursive: true }) })
  return path
}

it('tells of every change while the directories it brings are watched as they come', { timeout: 30_000 }, async () => {
  const parent = directory()
  const changed = vi.fn()
  const stops = [watchDirectory(parent, changed)]
  onTestFinished(() => { for (const stop of stops) stop() })
  for (let index = 0; index < 60; index += 1) {
    changed.mockClear()
    const made = join(parent, `made-${String(index)}`)
    mkdirSync(made)
    stops.push(watchDirectory(made, () => {}))
    await vi.waitFor(() => { expect(changed).toHaveBeenCalled() }, { timeout: 2000, interval: 5 })
  }
})

it('says nothing of a directory that did not change, nor after it was let go', async () => {
  const quiet = directory()
  const changed = vi.fn()
  const stop = watchDirectory(quiet, changed)
  // The system may still tell of the making of the directory itself.
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  changed.mockClear()
  const other = watchDirectory(directory(), () => {})
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  other()
  expect(changed).not.toHaveBeenCalled()
  stop()
  mkdirSync(join(quiet, 'late'))
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  expect(changed).not.toHaveBeenCalled()
})

const watchesTrees = process.platform === 'darwin' || process.platform === 'win32'

it.runIf(watchesTrees)('tells of what comes and goes deep below a directory, by its path from there', async () => {
  const root = directory()
  mkdirSync(join(root, 'a', 'b'), { recursive: true })
  const observer = { changed: vi.fn(), failed: vi.fn() }
  const stop = watchDirectoryTree(root, observer)
  onTestFinished(stop)
  // The system's watch is in place a moment after it is asked for.
  await vi.waitFor(() => {
    writeFileSync(join(root, 'a', 'b', `${String(observer.changed.mock.calls.length)}.txt`), '')
    expect(observer.changed).toHaveBeenCalledWith('a/b/0.txt')
  }, { timeout: 5000, interval: 100 })
  rmSync(join(root, 'a', 'b', '0.txt'))
  observer.changed.mockClear()
  await vi.waitFor(() => { expect(observer.changed).toHaveBeenCalledWith('a/b/0.txt') }, { timeout: 5000 })
  stop()
  observer.changed.mockClear()
  writeFileSync(join(root, 'late.txt'), '')
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  expect(observer.changed).not.toHaveBeenCalled()
  expect(observer.failed).not.toHaveBeenCalled()
})

it.runIf(watchesTrees)('tells the observer of a tree that anything may have changed after other watches began or ended, and not after its own', async () => {
  const observer = { changed: vi.fn(), failed: vi.fn() }
  const unsure = (): number => observer.changed.mock.calls.filter(([path]) => path === undefined).length
  const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 300) })
  onTestFinished(watchDirectoryTree(directory(), observer))
  await settle()
  expect(unsure()).toBe(0)
  const others = [watchDirectory(directory(), () => {}), watchDirectory(directory(), () => {})]
  await settle()
  expect(unsure()).toBe(1)
  for (const stop of others) stop()
  // They end a little later, one after the other, and count as one.
  await vi.waitFor(() => { expect(unsure()).toBe(2) }, { timeout: 5000 })
  await settle()
  expect(unsure()).toBe(2)
})

it('goes on telling of changes while many watches end', { timeout: 15_000 }, async () => {
  const parent = directory()
  const changed = vi.fn()
  onTestFinished(watchDirectory(parent, changed))
  const others = Array.from({ length: 40 }, () => watchDirectory(directory(), () => {}))
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  const before = endedSince(0)
  for (const stop of others) stop()
  for (let made = 0; endedSince(0) < before + others.length; made += 1) {
    changed.mockClear()
    writeFileSync(join(parent, `made-${String(made)}`), '')
    await vi.waitFor(() => { expect(changed).toHaveBeenCalled() }, { timeout: 1500, interval: 5 })
  }
})

it.runIf(process.platform === 'darwin')('ends watches later and one at a time, as each holds up the whole process', { timeout: 15_000 }, async () => {
  const before = ends.length
  const stops = Array.from({ length: 3 }, () => watchDirectory(directory(), () => {}))
  const ended = (): number => endedSince(before)
  for (const stop of stops) stop()
  await new Promise((resolve) => { setTimeout(resolve, 500) })
  expect(ended()).toBe(0)
  const seen = new Set<number>()
  await vi.waitFor(() => {
    seen.add(ended())
    expect(ended()).toBe(3)
  }, { timeout: 5000, interval: 5 })
  expect([...seen]).toEqual([0, 1, 2, 3])
})

it.skipIf(watchesTrees)('refuses a whole tree where it would take a watch for each directory', () => {
  expect(() => watchDirectoryTree(directory(), { changed: vi.fn(), failed: vi.fn() })).toThrow('whole directory tree')
})
