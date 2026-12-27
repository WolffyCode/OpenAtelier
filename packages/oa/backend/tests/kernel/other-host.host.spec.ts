/** A second Host can replace the supervisor before the first Host's reconnect timer fires. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { test, vi } from 'vitest'
import { ChannelFiles } from '../../src/kernel/storage.ts'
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

test('an upgrade taking over during quit is not mistaken for the outgoing supervisor', { timeout: 65_000 }, async (context) => {
  const setup = desktop(context)
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(setup.environment.PATH, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const input = { ...setup, providers: {} }
  const signal = AbortSignal.timeout(55_000)
  const first = startTestKernel(input)
  const files = new ChannelFiles(setup)
  const { client } = await first.kernel.connect(signal)
  console.info('test supervisor pid', first.kernel.process?.pid)
  const second = startTestKernel(input)
  try {
    await second.kernel.connect(signal)
    const close = client.close.bind(client)
    vi.spyOn(client, 'close').mockImplementationOnce(async () => {
      await close()
      await second.kernel.restart()
      const fresh = await readDaemonInstance(files.home)
      assert.ok(fresh)
      console.info('test supervisor pid', fresh.pid)
      files.save(fresh, 'newer')
    })
    await first.stop()
    const live = await readDaemonInstance(files.home)
    assert.ok(live && live.pid === second.kernel.process?.pid)
  } finally {
    const live = await readDaemonInstance(files.home)
    if (live && live.pid === second.kernel.process?.pid) files.save(live, '0.22.4')
    await second.stop()
  }
})
