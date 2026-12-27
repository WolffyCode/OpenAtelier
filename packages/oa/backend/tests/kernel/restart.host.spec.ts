/** Command forwarding must never advertise a superseded process or expose either socket. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { test } from 'vitest'
import { startTestKernel } from '../support/kernel.ts'
import { desktop } from './fixture.ts'

test('simultaneous restart requests replace the advertised supervisor once and never publish addresses', { timeout: 60_000 }, async (context) => {
  const { root, environment } = desktop(context)
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(environment.PATH, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const { kernel, borrowed, stop } = startTestKernel({ root, environment, providers: {} })
  const signal = AbortSignal.timeout(50_000)
  const record = () => kernel.process
  try {
    assert.equal(record(), undefined)
    assert.equal(borrowed.process, undefined)
    const connection = await kernel.connect(signal)
    const before = record()
    assert.ok(before)
    console.info('test supervisor pid', before.pid)
    assert.equal(kernel.home, join(root, 'paseo'))
    assert.equal((await readDaemonInstance(kernel.home))?.pid, before.pid)
    assert.ok(!('listen' in before) && !('ownerEndpoint' in before))
    assert.deepEqual(borrowed.process, before)
    const restarts = Promise.all([kernel.restart(), kernel.restart()])
    await restarts
    const after = record()
    assert.ok(after)
    console.info('test supervisor pid', after.pid)
    assert.notEqual(after.pid, before.pid)
    assert.equal((await readDaemonInstance(kernel.home))?.startedAt, after.startedAt)
    assert.ok(!('listen' in after) && !('ownerEndpoint' in after))
    assert.deepEqual(borrowed.process, after)
    assert.equal((await borrowed.acquire(signal)).generation, 2)
    assert.ok(connection.ended.aborted)
    assert.throws(() => process.kill(before.pid, 0), { code: 'ESRCH' })
  } finally {
    await stop()
  }
  assert.equal(record(), undefined)
  assert.equal(borrowed.process, undefined)
})
