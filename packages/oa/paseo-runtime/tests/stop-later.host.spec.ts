/** A daemon that could not be stopped with its Host is stopped soon after, unless another Host took it over. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext, vi } from 'vitest'
import { createHostClient } from '@getpaseo/client/node'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { processStartedAt } from '../src/process-start.ts'
import { PaseoRuntime, stopBudgetMs } from '../src/runtime.ts'
import { serverResources } from '../src/resources.ts'

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

const repository = join(import.meta.dirname, '../../../..')
const script = join(import.meta.dirname, '../scripts/stop-later.mjs')
const heldWait = pathToFileURL(join(import.meta.dirname, 'support/held-wait.mjs')).href
const startMs = 90_000
/** How much early a timer may fire. */
const timerSlackMs = 50

/** One Host's runtime on the real daemon, and what it asks to have stopped later. */
async function real(context: TestContext) {
  const { env } = isolation(context)
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  const requireServer = createRequire(join(import.meta.dirname, '../package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const environment = { HOME: env.HOME, PATH: env.PATH, TMPDIR: env.TMPDIR, LANG: 'en_US.UTF-8' }
  const asked: [home: string, journal: string, waitMs: number][] = []
  const acquired = Promise.withResolvers<{ pid: number }>()
  /** The real one, which also tells the test as soon as a daemon has its lock and is in the journal. */
  const startDaemonInstance: Control['startDaemonInstance'] = input => control.startDaemonInstance({
    ...input,
    onAcquired: (daemon) => {
      input.onAcquired?.(daemon)
      acquired.resolve(daemon)
    },
  })
  const host = () => new PaseoRuntime({
    root: env.OA_DATA_ROOT, channel: 'alpha', installationId: 'stop-later', providers: {},
    control: { ...control, startDaemonInstance }, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', environment, stopLater: (...request) => { asked.push(request) }, processStartedAt,
    timeoutMs: startMs, retries: 0, retryDelayMs: 0, report: () => {},
  })
  return { runtime: host(), host, control, environment, asked, acquired: acquired.promise, home: env.PASEO_HOME, journal: join(env.OA_DATA_ROOT, 'oa', 'contract', 'paseo-instance.json') }
}

test('the daemon goes once the wait is over, and stays when another Host took it over', { timeout: 2 * startMs }, async (context) => {
  const { runtime, host, control, environment, asked } = await real(context)
  const lease = await runtime.acquire(AbortSignal.timeout(startMs))
  runtime.recordProbe('discovery', lease.generation, 'start')
  const stopped = await runtime.stop('quit', performance.now() + startMs, AbortSignal.timeout(startMs))
  assert.deepEqual(stopped, { kind: 'pending', reason: 'refresh' })
  const [home, journal, waitMs] = asked[0]!
  /** Runs the script to its end. `meanwhile` happens during its wait, after it has read the journal. */
  const run = async (meanwhile = async () => {}) => {
    const child = spawn(process.execPath, ['--import', heldWait, script, home, journal, String(waitMs)], {
      env: { ...environment, PASEO_HOME: home }, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    })
    const ended = once(child, 'exit')
    assert.deepEqual(await Promise.race([once(child, 'message'), ended]), [waitMs, undefined])
    await meanwhile()
    child.send('over')
    assert.deepEqual(await ended, [0, null])
    return await control.readDaemonInstance(home)
  }
  const next = host()
  const daemon = await run(async () => { await next.acquire(AbortSignal.timeout(startMs)) })
  assert.ok(daemon)
  assert.equal(next.health.state, 'online')
  await next.stop('quit', performance.now() + startMs, AbortSignal.timeout(startMs))
  assert.equal(await run(), null)
})

test('a daemon started while another one still held its private channel is not left behind', { timeout: 2 * startMs }, async (context) => {
  const { runtime, host, control, home, journal } = await real(context)
  await runtime.acquire(AbortSignal.timeout(startMs))
  // Its Host is gone, so it starts no other daemon when this one ends.
  await runtime.freeze(AbortSignal.timeout(startMs))
  const held = await control.readDaemonInstance(home)
  assert.ok(held)
  // It looks for its lock every 30 seconds and ends when that is gone. Its supervisor does so, and holds still meanwhile.
  process.kill(held.pid, 'SIGSTOP')
  let isHeld = true
  context.onTestFailed(() => { if (isHeld) process.kill(-held.pid, 'SIGKILL') })
  const aside = `${home}.aside`
  // Its directory went away under it, as when somebody starts over with fresh data.
  renameSync(home, aside)
  rmSync(journal)
  const next = host()
  await assert.rejects(next.acquire(AbortSignal.timeout(startMs)), /still serves this home/)
  assert.deepEqual([next.health, await control.readDaemonInstance(home)], [{ state: 'offline', reason: 'leaving' }, null])
  process.kill(held.pid, 'SIGTERM')
  process.kill(held.pid, 'SIGCONT')
  await vi.waitFor(() => { assert.throws(() => process.kill(-held.pid, 0), { code: 'ESRCH' }) }, { timeout: startMs, interval: 100 })
  isHeld = false
  assert.equal((await next.acquire(AbortSignal.timeout(startMs))).generation, 1)
  assert.deepEqual(await next.stop('quit', performance.now() + startMs, AbortSignal.timeout(startMs)), { kind: 'stopped' })
})

for (const budgetMs of [startMs, 0]) {
  test(`no process is left of a daemon whose Host stops while it starts and has ${budgetMs} ms for it`, { timeout: 2 * startMs }, async (context) => {
    const { runtime, control, environment, asked, acquired, home, journal } = await real(context)
    const waiting = assert.rejects(runtime.acquire(AbortSignal.timeout(startMs)))
    const { pid } = await acquired
    const { owner } = JSON.parse(readFileSync(journal, 'utf8')) as { owner: { pid: number; stage: string } }
    assert.deepEqual([owner.pid, owner.stage], [pid, 'acquired'])
    const asking = performance.now()
    const result = await runtime.stop('quit', asking + budgetMs, AbortSignal.timeout(startMs))
    const waitedMs = performance.now() - asking
    // Without time the Host leaves at once, and with it on a machine so busy that the daemon outlasts the time a stop has.
    // What it asked for does the rest.
    const isLeft = result.kind === 'pending'
    assert.deepEqual(result, isLeft ? { kind: 'pending', reason: 'timeout' } : { kind: 'stopped' })
    assert.ok(isLeft ? waitedMs >= Math.min(budgetMs, stopBudgetMs) - timerSlackMs : budgetMs > 0)
    const later = asked.map(request => [script, ...request.map(String)])
    assert.equal(later.length, isLeft ? 1 : 0)
    for (const request of later) {
      const child = spawn(process.execPath, request, { env: { ...environment, PASEO_HOME: home }, stdio: 'inherit' })
      assert.deepEqual(await once(child, 'exit'), [0, null])
    }
    await waiting
    assert.equal(await control.readDaemonInstance(home), null)
    // Its supervisor leads the group that its workers are in.
    assert.throws(() => process.kill(-owner.pid, 0), { code: 'ESRCH' })
  })
}

test('a process that got the PID of a crashed daemon lives on, and another daemon starts', { timeout: 2 * startMs }, async (context) => {
  const { runtime, host, control, home, journal } = await real(context)
  await runtime.acquire(AbortSignal.timeout(startMs))
  await runtime.freeze(AbortSignal.timeout(startMs))
  const daemon = await control.readDaemonInstance(home)
  assert.ok(daemon)
  process.kill(-daemon.pid, 'SIGKILL')
  await vi.waitFor(() => { assert.throws(() => process.kill(-daemon.pid, 0), { code: 'ESRCH' }) }, { timeout: startMs, interval: 100 })
  const other = spawn('/bin/sleep', ['600'], { stdio: 'ignore' })
  context.onTestFinished(() => { other.kill() })
  // The records of a daemon that had this PID a minute ago.
  const earlier = { pid: other.pid, startedAt: new Date(Date.now() - 60_000).toISOString() }
  const lockFile = join(home, 'paseo.pid')
  writeFileSync(lockFile, JSON.stringify({ ...daemon, ...earlier }))
  const { identity, owner } = JSON.parse(readFileSync(journal, 'utf8')) as { identity: object; owner: object }
  writeFileSync(journal, JSON.stringify({ identity, owner: { ...owner, ...earlier } }))
  const next = host()
  await next.acquire(AbortSignal.timeout(startMs))
  assert.notEqual((await control.readDaemonInstance(home))?.pid, other.pid)
  assert.deepEqual([other.exitCode, other.signalCode], [null, null])
  assert.deepEqual(await next.stop('quit', performance.now() + startMs, AbortSignal.timeout(startMs)), { kind: 'stopped' })
})
