import { chmodSync, closeSync, linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openLock, recoverLease, secure } from '../src/lease.ts'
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

test('a guarded start does not retry a file identity failure', async (t) => {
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

test('stale recovery only removes a matching private stage directly below tmp', (t) => {
  const root = mkdtempSync('/tmp/oa-backend-lock-')
  const stage = mkdtempSync('/tmp/oa-paseo-')
  const nested = mkdtempSync(join(root, 'oa-paseo-'))
  const other = mkdtempSync('/tmp/oa-unrelated-')
  const link = stage + '-link'
  symlinkSync(other, link)
  t.onTestFinished(() => {
    for (const path of [link, other, stage, root]) rmSync(path, { recursive: true, force: true })
  })
  const file = join(root, 'paseo.lock')
  const initial = openLock(file, 'recover')
  const lease = recoverLease(root, initial)
  closeSync(initial)
  function recover(directory: string, identity: string) {
    writeFileSync(file, JSON.stringify({ ...lease, stage: { directory, identity } }))
    const fd = openLock(file, 'recover')
    try { expect(recoverLease(root, fd)).toEqual(lease) } finally { closeSync(fd) }
  }
  for (const directory of [nested, other]) {
    const original = secure(directory, 'directory')
    recover(directory, original)
    expect(secure(directory, 'directory')).toBe(original)
  }
  recover(link, secure(other, 'directory'))
  expect(lstatSync(link).isSymbolicLink()).toBe(true)
  const original = secure(stage, 'directory')
  recover(stage, secure(other, 'directory'))
  expect(secure(stage, 'directory')).toBe(original)
  recover(stage, original)
  expect(lstatSync(stage, { throwIfNoEntry: false })).toBeUndefined()
})
