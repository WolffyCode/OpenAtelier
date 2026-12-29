import { chmodSync, linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { lockBackend } from '../src/index.ts'

test('an occupied backend identifies the current owner without changing its permanent record', async (t) => {
  const root = mkdtempSync('/tmp/oa-backend-lock-')
  t.onTestFinished(() => rmSync(root, { recursive: true }))
  const path = join(root, 'backend.lock')
  const close = await lockBackend(root)
  const file = lstatSync(path)
  const record = readFileSync(path, 'utf8')
  const { pid, startedAt } = JSON.parse(record)
  try {
    expect(pid).toBe(process.pid)
    expect(new Date(startedAt).toISOString()).toBe(startedAt)
    expect(file.mode & 0o777).toBe(0o600)
    await expect(lockBackend(root)).rejects.toThrow(`${root} 已由进程 ${pid} 占用，启动时间 ${startedAt}`)
    expect(readFileSync(path, 'utf8')).toBe(record)
    expect(lstatSync(path).mtimeMs).toBe(file.mtimeMs)
  } finally { close() }
  expect(lstatSync(path).ino).toBe(file.ino)
  writeFileSync(path, JSON.stringify({ pid: process.ppid, startedAt }))
  const again = await lockBackend(root)
  try {
    expect(lstatSync(path).ino).toBe(file.ino)
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(process.pid)
  } finally { again() }
})

test('a lock path cannot redirect owner diagnostics to another file', async (t) => {
  const root = mkdtempSync('/tmp/oa-backend-lock-')
  t.onTestFinished(() => rmSync(root, { recursive: true }))
  const other = join(root, 'unrelated')
  writeFileSync(other, 'unrelated', { mode: 0o600 })
  for (const link of [symlinkSync, linkSync]) {
    const path = join(root, 'backend.lock')
    link(other, path)
    await expect(lockBackend(root)).rejects.toThrow()
    expect(readFileSync(other, 'utf8')).toBe('unrelated')
    rmSync(path)
  }
})

test('resume does not retry a file identity failure', async (t) => {
  const root = mkdtempSync('/tmp/oa-invalid-lock-')
  t.onTestFinished(() => rmSync(root, { recursive: true }))
  const path = join(root, 'backend.lock')
  writeFileSync(path, 'other', { mode: 0o644 })
  chmodSync(path, 0o644)
  const start = performance.now()
  await expect(lockBackend(root, true)).rejects.toMatchObject({ code: 'oa:runtime.identity' })
  expect(performance.now() - start).toBeLessThan(1000)
  expect(readFileSync(path, 'utf8')).toBe('other')
})
