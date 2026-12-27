/** A second Host can replace the supervisor before the first Host's reconnect timer fires. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { test, vi } from 'vitest'
import { startTestKernel } from '../support/kernel.ts'
import { desktop } from './fixture.ts'

const timeout = 20_000

test('a peer restarting the daemon replaces the old connection, process record and raw channel together', { timeout: 65_000 }, async (context) => {
  const { root, environment } = desktop(context)
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(environment.PATH, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const input = { root, environment, providers: {} }
  const signal = AbortSignal.timeout(55_000)
  const first = startTestKernel(input)
  try {
    const second = startTestKernel(input)
    try {
      const [original] = await Promise.all([first.kernel.connect(signal), second.kernel.connect(signal)])
      const before = first.kernel.process
      assert.ok(before)
      console.info('test supervisor pid', before.pid)
      assert.equal(second.kernel.process?.pid, before.pid)
      await second.kernel.restart()
      const after = second.kernel.process
      assert.ok(after && after.pid !== before.pid)
      console.info('test supervisor pid', after.pid)
      await vi.waitFor(() => { assert.equal(first.kernel.process?.pid, after.pid) }, { timeout })
      assert.equal(original.ended.aborted, true)
      const { channel, process } = await first.kernel.openChannel(signal)
      channel.destroy()
      assert.equal(process.pid, after.pid)
      await first.stop()
      assert.equal(await readDaemonInstance(first.kernel.home), null)
    } finally {
      await second.stop()
    }
  } finally {
    await first.stop()
  }
})
