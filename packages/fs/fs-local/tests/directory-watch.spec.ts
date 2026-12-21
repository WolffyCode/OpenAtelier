/** Changes of a watched directory are told of even when watches of others begin and end around them. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { watchDirectory } from '../src/directory-watch.ts'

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
