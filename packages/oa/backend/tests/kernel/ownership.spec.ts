import assert from 'node:assert/strict'
import { existsSync, linkSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import { test } from 'vitest'
import { ChannelFiles, IdentityConflict } from '../../src/kernel/storage.ts'
import { desktop } from './fixture.ts'
import { failureMessages } from '../../src/kernel/diagnostics.ts'

function lockOf(files: ChannelFiles): DaemonInstance {
  return {
    pid: process.pid, startedAt: new Date().toISOString(), uid: process.getuid!(), hostname: 'fixture',
    listen: files.listen, serverId: 'same-server',
  }
}

test('ownership binds the installation, process lifetime, user, server and private listener', (context) => {
  const install = desktop(context)
  const files = new ChannelFiles(install)
  const lock = lockOf(files)
  assert.throws(() => files.checkOwnership(lock), IdentityConflict)
  files.save(lock, 'older')
  assert.equal(new ChannelFiles(install).checkOwnership(lock).version, 'older')
  const other = new ChannelFiles({ ...install, installationId: 'foreign' })
  assert.throws(() => other.checkOwnership(lock), IdentityConflict)
  for (const changed of [
    { pid: lock.pid + 1 }, { startedAt: '2030-01-01T00:00:00.000Z' }, { uid: lock.uid + 1 },
    { desktopManaged: true }, { listen: 'elsewhere' }, { serverId: 'different' }, { ownerEndpoint: 'alternate.sock' },
  ]) {
    assert.throws(() => files.checkOwnership({ ...lock, ...changed }), IdentityConflict)
  }
  assert.throws(() => files.ownerChannel(join(files.home, 'wrong.sock')), IdentityConflict)
})

test('a dead lock is never discarded on another installation’s behalf', (context) => {
  const files = new ChannelFiles(desktop(context))
  const lock = lockOf(files)
  const file = join(files.home, 'paseo.pid')
  writeFileSync(file, JSON.stringify(lock))
  assert.throws(() => { files.verifyAbandonedLock() }, IdentityConflict)
  files.save(lock, 'older')
  const before = readFileSync(file)
  files.verifyAbandonedLock()
  assert.deepEqual(readFileSync(file), before)
  linkSync(file, join(files.home, 'alias'))
  assert.throws(() => { files.verifyAbandonedLock() }, IdentityConflict)
  assert.ok(existsSync(file))
})

test('expected omissions do not hide other errors or consume the last log lines', () => {
  const failed = (pluginId: string) => JSON.stringify({
    module: 'plugin-service', msg: 'Failed to start built-in plugin', pluginId,
    err: { message: `Plugin manifest is missing: ${pluginId}/paseo-plugin.json` },
  })
  const message = JSON.stringify({ msg: 'Worker exited', code: 1 })
  const log = [message, ...Array<string>(20).fill(failed('codex-usage-source')), failed('worktree-include')]
  assert.deepEqual(failureMessages(log.join('\n')), ['Worker exited', 'Failed to start built-in plugin'])
})

test('an intended launch never claims an older lock, a different user or a different listener', (context) => {
  const files = new ChannelFiles(desktop(context))
  files.configure()
  files.beginLaunch('fixture', Date.now(), undefined)
  const lock = { ...lockOf(files), startedAt: new Date(Date.now() + 1).toISOString() }
  for (const changed of [{ startedAt: new Date(0).toISOString() }, { uid: lock.uid + 1 }, { listen: 'foreign' }]) {
    assert.throws(() => files.checkOwnership({ ...lock, ...changed }), IdentityConflict)
  }
  writeFileSync(join(files.home, 'paseo.pid'), JSON.stringify({ ...lock, listen: 'foreign' }))
  assert.throws(() => { files.verifyAbandonedLock() }, IdentityConflict)
  assert.equal(files.checkOwnership(lock).pid, lock.pid)
  assert.throws(() => files.checkOwnership({ ...lock, pid: lock.pid + 1 }), IdentityConflict)
})

test('startup diagnostics hide credentials even in otherwise readable log messages', () => {
  const line = JSON.stringify({ msg: 'Credential sk-TEST-NOT-A-KEY-123456 rejected' })
  assert.deepEqual(failureMessages(line), ['Credential •••• rejected'])
})
