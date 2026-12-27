/** Exercise both sides of supervisor recovery without touching any process outside this fixture. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSameDaemonInstance, readDaemonInstance } from '@getpaseo/server/daemon-control'
import { test, vi } from 'vitest'
import { Instance } from '../../src/kernel/instance.ts'
import { startTestKernel } from '../support/kernel.ts'
import { desktop } from './fixture.ts'

const timeout = 30_000

test('worker loss reconnects the shared client; supervisor loss replaces it and both retain the turn', { timeout: 90_000 }, async (context) => {
  const { root, environment } = desktop(context)
  const script = join(import.meta.dirname, 'held-agent.mjs')
  writeFileSync(join(environment.PATH, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o700 })
  writeFileSync(join(environment.PATH, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  const home = join(root, 'paseo')
  const signal = AbortSignal.timeout(75_000)
  const { kernel, borrowed, stop } = startTestKernel({
    root, environment, providers: { claude: { enabled: true, env: { FIXTURE_ENV: 'present' } } },
  })
  try {
    const first = await kernel.connect(signal)
    const initial = await borrowed.acquire(signal)
    const supervisor = await readDaemonInstance(home)
    assert.ok(supervisor && supervisor.pid > 1)
    console.info('test supervisor pid', supervisor.pid)
    const worker = JSON.parse(readFileSync(join(home, 'worker-owner-endpoint.json'), 'utf8')) as {
      supervisorPid: number
      pid: number
      serverId: string
    }
    assert.equal(worker.supervisorPid, supervisor.pid)
    assert.equal(worker.serverId, initial.serverId)
    assert.ok(Number.isSafeInteger(worker.pid) && worker.pid > 1)
    console.info('test worker pid', worker.pid)
    const agent = await first.client.createAgent({ provider: 'claude', cwd: root, initialPrompt: 'check persistence' })
    const history = async () => {
      const { client } = await kernel.connect(signal)
      const { entries } = await client.fetchAgentTimeline(agent.id)
      assert.ok(JSON.stringify(entries).includes('finished'))
      return entries
    }
    const before = await vi.waitFor(history, { timeout })
    const parent = execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(worker.pid)], { encoding: 'utf8' })
    assert.equal(Number(parent), supervisor.pid)
    process.kill(worker.pid, 'SIGKILL')
    await vi.waitFor(() => { assert.ok(initial.lost.aborted) }, { timeout })
    const second = await borrowed.acquire(signal)
    assert.equal(second.generation, 2)
    assert.equal(second.client, first.client)
    assert.equal(first.ended.aborted, false)
    assert.deepEqual(await history(), before)
    const same = await readDaemonInstance(home)
    assert.ok(same && isSameDaemonInstance(same, supervisor))
    const checks = vi.spyOn(Instance.prototype, 'running').mockRejectedValueOnce(new Error('temporary lock read failure'))
    context.onTestFinished(() => { checks.mockRestore() })
    process.kill(supervisor.pid, 'SIGKILL')
    await vi.waitFor(() => { assert.ok(second.lost.aborted) }, { timeout })
    assert.equal(kernel.status.state, 'reconnecting')
    assert.equal(kernel.process, undefined)
    assert.equal(borrowed.process, undefined)
    const third = await borrowed.acquire(signal)
    const replacement = await readDaemonInstance(home)
    assert.ok(replacement)
    console.info('test supervisor pid', replacement.pid)
    assert.notEqual(replacement.pid, supervisor.pid)
    assert.ok(first.ended.aborted)
    assert.notEqual(first.client, third.client)
    assert.equal(third.generation, 3)
    assert.deepEqual(await history(), before)
  } finally {
    await stop()
  }
  assert.equal(await readDaemonInstance(home), null)
})
