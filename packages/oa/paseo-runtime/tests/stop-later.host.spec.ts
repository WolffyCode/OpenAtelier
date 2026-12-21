/** A daemon that could not be stopped with its Host is stopped soon after, unless another Host took it over. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext, vi } from 'vitest'
import { createHostClient } from '@getpaseo/client/node'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import { serverResources } from '../src/resources.ts'

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

const repository = join(import.meta.dirname, '../../../..')
const script = join(import.meta.dirname, '../scripts/stop-later.mjs')
const startMs = 90_000
const waitMs = 500

/** One Host's runtime on the real daemon, and what it asks to have stopped later. */
async function real(context: TestContext) {
  const { env } = isolation(context)
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  const requireServer = createRequire(join(import.meta.dirname, '../package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const environment = { HOME: env.HOME, PATH: env.PATH, TMPDIR: env.TMPDIR, LANG: 'en_US.UTF-8' }
  const asked: [home: string, journal: string, waitMs: number][] = []
  const runtime = new PaseoRuntime({
    root: env.OA_DATA_ROOT, channel: 'alpha', installationId: 'stop-later', providers: {},
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', environment, stopLater: (...request) => { asked.push(request) },
    timeoutMs: startMs, retries: 0, retryDelayMs: 0, report: () => {},
  })
  return { runtime, control, environment, asked, home: env.PASEO_HOME, journal: join(env.OA_DATA_ROOT, 'oa', 'contract', 'paseo-instance.json') }
}

test('the daemon goes once the wait is over, and stays while its journal has a newer owner', { timeout: 2 * startMs }, async (context) => {
  const { runtime, control, environment, asked } = await real(context)
  const lease = await runtime.acquire(AbortSignal.timeout(startMs))
  runtime.recordProbe('discovery', lease.generation, 'start')
  const stopped = await runtime.stop('quit', performance.now() + startMs, AbortSignal.timeout(startMs))
  assert.deepEqual(stopped, { kind: 'pending', reason: 'refresh' })
  const [home, journal] = asked[0]!
  /** Runs the script to its end, changing the journal while it waits if asked to. */
  const run = async (change?: () => void) => {
    const child = spawn(process.execPath, [script, home, journal, String(waitMs)], { env: { ...environment, PASEO_HOME: home }, stdio: 'inherit' })
    // Changed all along, since nothing tells when the script has read it for the first time.
    const changing = setInterval(() => change?.(), waitMs / 10)
    assert.deepEqual(await once(child, 'exit'), [0, null])
    clearInterval(changing)
    return await control.readDaemonInstance(home)
  }
  const daemon = await run(() => { writeFileSync(journal, `${readFileSync(journal, 'utf8')}\n`) })
  assert.ok(daemon)
  assert.equal(await run(), null)
})

for (const { budgetMs, result } of [
  { budgetMs: startMs, result: { kind: 'stopped' } },
  // The Host leaves at once, and what it asked for does the rest.
  { budgetMs: 0, result: { kind: 'pending', reason: 'timeout' } },
]) {
  test(`no process is left of a daemon whose Host stops while it starts and has ${budgetMs} ms for it`, { timeout: 2 * startMs }, async (context) => {
    const { runtime, control, environment, asked, home, journal } = await real(context)
    const waiting = assert.rejects(runtime.acquire(AbortSignal.timeout(startMs)))
    const owner = await vi.waitFor(() => (
      (JSON.parse(readFileSync(journal, 'utf8')) as { owner?: { pid: number; stage: string } }).owner ?? assert.fail('not started')
    ), { timeout: startMs, interval: 20 })
    assert.equal(owner.stage, 'acquired')
    assert.deepEqual(await runtime.stop('quit', performance.now() + budgetMs, AbortSignal.timeout(startMs)), result)
    const later = asked.map(request => [script, ...request.map(String)])
    assert.equal(later.length, budgetMs === 0 ? 1 : 0)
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
