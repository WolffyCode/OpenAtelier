/** Separate Hosts, each with its own module graph, startup clock, connection and copy of the launcher. */
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDaemonInstance, stopDaemonInstance } from '@getpaseo/server/daemon-control'
import { test, vi, type TestContext } from 'vitest'
import { ChannelFiles } from '../../src/kernel/storage.ts'
import { desktop } from './fixture.ts'

const timeout = 25_000

function installation(context: TestContext) {
  const setup = desktop(context)
  const files = new ChannelFiles(setup)
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(setup.environment.PATH, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  context.onTestFinished(async () => {
    const remaining = await readDaemonInstance(files.home)
    if (!remaining) return
    console.info('test supervisor pid', remaining.pid)
    files.checkOwnership(remaining)
    await stopDaemonInstance(files.home, { instance: remaining, timeoutMs: timeout })
  })
  function start(gap = 0) {
    const child = fork(join(import.meta.dirname, 'host-child.ts'), [setup.root, String(gap)], {
      execArgv: ['--import', 'tsx/esm'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: setup.environment,
    })
    assert.ok(child.pid)
    console.info('test Host pid', child.pid)
    let failure = ''
    child.stderr?.on('data', (data: Buffer) => {
      const output = data.toString()
      const code = /\bE[A-Z_]{3,}\b/u.exec(output)?.[0]
      const location = /[a-z-]+\.ts:\d+:\d+/u.exec(output)?.[0]
      if (code || location) failure = [code, location].filter(Boolean).join(' ')
    })
    const ended = once(child, 'exit')
    let last: { state: string; pid?: number } | undefined
    child.on('message', (message: { state: string; pid?: number }) => { last = message })
    context.onTestFinished(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await ended
    })
    return {
      async online() {
        await vi.waitFor(() => {
          assert.ok(last?.state === 'online' || last?.state === 'offline' || child.exitCode !== null)
        }, { timeout })
        assert.equal(child.exitCode, null, failure)
        assert.equal(last?.state, 'online')
        assert.ok(last?.pid)
        console.info('test supervisor pid', last.pid)
        return last.pid
      },
      async crash() {
        child.kill('SIGKILL')
        await ended
      },
      async quit() {
        child.send('stop')
        await ended
        assert.equal(child.exitCode, 0)
      },
    }
  }
  return { start, files }
}

for (const gap of [0, 600, 1200]) {
  test(`two Hosts starting ${gap} ms apart and their successor recognize the same supervisor`, { timeout: 90_000 }, async (context) => {
    const { start, files } = installation(context)
    const first = start()
    const peer = start(gap)
    const [pid, other] = await Promise.all([first.online(), peer.online()])
    assert.equal(pid, other)
    await Promise.all([first.crash(), peer.crash()])
    const next = start()
    assert.equal(await next.online(), pid)
    await next.quit()
    assert.equal(await readDaemonInstance(files.home), null)
  })
}

test('quitting before an abandoned lock is replaced does not strand the next startup', { timeout: 90_000 }, async (context) => {
  const { start, files } = installation(context)
  const first = start()
  const pid = await first.online()
  await first.crash()
  const lock = await readDaemonInstance(files.home)
  assert.ok(lock && lock.pid === pid)
  process.kill(pid, 'SIGKILL')
  await vi.waitFor(async () => { assert.equal(await readDaemonInstance(files.home), null) }, { timeout })
  assert.ok(existsSync(join(files.home, 'paseo.pid')))
  const interrupted = start()
  await vi.waitFor(() => {
    const intent = files.owner()
    assert.ok(intent && 'launchingAt' in intent)
  }, { timeout, interval: 5 })
  await interrupted.quit()
  const next = start()
  assert.notEqual(await next.online(), pid)
  await next.quit()
  assert.equal(await readDaemonInstance(files.home), null)
})
