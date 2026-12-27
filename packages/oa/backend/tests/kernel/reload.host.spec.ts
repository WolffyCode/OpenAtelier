/** A provider command remains in the same turn across Cordis plugin disposal and reactivation. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { isSameDaemonInstance, readDaemonInstance, stopDaemonInstance, type DaemonInstance } from '@getpaseo/server/daemon-control'
import { test, vi } from 'vitest'
import type { Kernel } from '../../src/kernel/contract.ts'
import { startKernel, type Config } from '../../src/kernel/index.ts'
import { desktop } from './fixture.ts'

const timeout = 30_000

test('reloading releases the client, not the supervisor or a running command; only quit stops it', { timeout: 90_000 }, async (context) => {
  const { root, channel, installationId, environment } = desktop(context)
  const home = join(root, 'paseo')
  const held = join(root, 'held')
  const release = join(root, 'release')
  const done = join(root, 'finished')
  const script = join(import.meta.dirname, 'held-agent.mjs')
  writeFileSync(join(environment.PATH, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o700 })
  writeFileSync(join(environment.PATH, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  const signal = AbortSignal.timeout(75_000)
  const ctx = new Context()
  let source: Parameters<NonNullable<Config['desktop']>['register']>[0] | undefined
  const activity = () => source
  const config: Config = {
    installationId, environment: { ...environment, OA_CHANNEL: channel, OA_DATA_ROOT: root },
    desktop: {
      register(activity) {
        assert.equal(source, undefined)
        source = activity
        return () => { source = undefined }
      },
    },
  }
  function load() {
    const ready = Promise.withResolvers<Kernel>()
    const plugin = ctx.plugin((scope) => { ready.resolve(startKernel(scope, config)) })
    return { plugin, ready: ready.promise }
  }
  let owned: DaemonInstance | null = null
  try {
    const first = load()
    const kernel = await first.ready
    const states = kernel.observe(signal)[Symbol.asyncIterator]()
    assert.deepEqual((await states.next()).value, { state: 'starting' })
    assert.deepEqual((await states.next()).value, { state: 'online', version: '0.22.4' })
    await states.return?.()
    owned = await readDaemonInstance(home)
    assert.ok(owned)
    console.info('test supervisor pid', owned.pid)
    const connection = await kernel.connect(signal)
    const raw = await kernel.openChannel(signal)
    raw.channel.destroy()
    assert.equal(raw.process.pid, owned.pid)
    assert.ok(!('listen' in raw.process) && !('ownerEndpoint' in raw.process))
    const agent = await connection.client.createAgent({ provider: 'claude', cwd: root, initialPrompt: 'hold this turn' })
    await vi.waitFor(() => { assert.ok(existsSync(held)) }, { timeout })
    const command = JSON.parse(readFileSync(held, 'utf8')) as { pid: number; id: string }
    assert.equal(command.id, agent.id)
    console.info('test provider pid', command.pid)
    await first.plugin.dispose()
    assert.ok(connection.ended.aborted)
    assert.equal(source, undefined)
    assert.equal((await readDaemonInstance(home))?.pid, owned.pid)
    const second = load()
    const next = await second.ready
    const resumed = await next.connect(signal)
    assert.equal((await readDaemonInstance(home))?.pid, owned.pid)
    assert.equal((await resumed.client.fetchAgent(agent.id))?.agent.status, 'running')
    writeFileSync(release, '')
    await vi.waitFor(() => { assert.ok(existsSync(done)) }, { timeout })
    assert.equal(Number(readFileSync(done, 'utf8')), command.pid)
    await vi.waitFor(async () => { assert.equal((await resumed.client.fetchAgent(agent.id))?.agent.status, 'idle') }, { timeout })
    const current = activity()
    assert.ok(current)
    await current.freeze(signal)
    assert.equal(await current.inspect(signal), 'idle')
    assert.deepEqual(await current.stop('quit', performance.now() + timeout, signal), { kind: 'stopped' })
    assert.equal(await readDaemonInstance(home), null)
    assert.ok(resumed.ended.aborted)
    await second.plugin.dispose()
  } finally {
    writeFileSync(release, '')
    await ctx.fiber.dispose()
    const lock = await readDaemonInstance(home)
    if (lock && owned && isSameDaemonInstance(owned, lock)) await stopDaemonInstance(home, { instance: lock })
  }
})
