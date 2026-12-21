/** A daemon that could not be stopped with its Host is stopped soon after, unless another Host took it over. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'vitest'
import { createHostClient } from '@getpaseo/client/node'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import { serverResources } from '../src/resources.ts'

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

const repository = join(import.meta.dirname, '../../../..')
const script = join(import.meta.dirname, '../scripts/stop-later.mjs')
const startMs = 90_000
const waitMs = 500

test('the daemon goes once the wait is over, and stays while its journal has a newer owner', { timeout: 2 * startMs }, async (context) => {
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
  const lease = await runtime.acquire(AbortSignal.timeout(startMs))
  runtime.recordProbe('discovery', lease.generation, 'start')
  const stopped = await runtime.stop('quit', performance.now() + startMs, AbortSignal.timeout(startMs))
  assert.deepEqual(stopped, { kind: 'pending', reason: 'refresh' })
  const [home, journal] = asked[0]!
  /** Runs the script to its end, changing the journal while it waits if asked to. */
  const run = async (change?: () => void) => {
    const child = spawn(process.execPath, [script, home, journal, String(waitMs)], { env: { ...environment, PASEO_HOME: home }, stdio: 'inherit' })
    const left = once(child, 'exit')
    setTimeout(() => change?.(), waitMs / 2)
    assert.deepEqual(await left, [0, null])
    return await control.readDaemonInstance(home)
  }
  const daemon = await run(() => { writeFileSync(journal, `${readFileSync(journal, 'utf8')}\n`) })
  assert.ok(daemon)
  assert.equal(await run(), null)
})
