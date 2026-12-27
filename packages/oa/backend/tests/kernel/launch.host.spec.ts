/** Competing Hosts can share a launch, but only an application quit may cancel it. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHostClient } from '@getpaseo/client/node'
import * as control from '@getpaseo/server/daemon-control'
import { test, vi, type TestContext } from 'vitest'
import { Instance } from '../../src/kernel/instance.ts'
import { ownDeployment, serverResources } from '../../src/kernel/resources.ts'
import { Runtime } from '../../src/kernel/runtime.ts'
import { desktop } from './fixture.ts'

type Launch = typeof control.startDaemonInstance

function service(context: TestContext, launch: Launch) {
  const installation = desktop(context)
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(installation.environment.PATH, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const server = serverResources(ownDeployment())
  return new Instance({
    ...installation, server, command: process.execPath, executable: 'node', timeoutMs: 15_000,
    control: { ...control, startDaemonInstance: launch },
    client: channel => createHostClient(channel, { clientId: randomUUID() }),
  })
}

test('a Host losing the launch race takes over the verified winning lock', { timeout: 40_000 }, async (context) => {
  let winner: control.DaemonInstance | undefined
  const instance = service(context, async (input) => {
    const result = await control.startDaemonInstance(input)
    winner = result.instance
    console.info('test supervisor pid', winner.pid)
    return { ...result, spawned: false }
  })
  try {
    const { client, lock } = await instance.open(AbortSignal.timeout(25_000))
    try {
      assert.equal(lock.pid, winner?.pid)
      assert.equal(client.getLastServerInfoMessage()?.serverId, lock.serverId)
    } finally {
      await client.close()
    }
  } finally {
    if (winner) await instance.stop(winner)
  }
})

test('a launch timeout before lock acquisition cannot start a second child on retry', { timeout: 12_000 }, async (context) => {
  const launch = vi.fn<Launch>().mockRejectedValue(new control.DaemonInstanceError('DAEMON_NOT_READY', 'delayed'))
  const instance = service(context, launch)
  const signal = AbortSignal.timeout(8_000)
  await assert.rejects(instance.open(signal))
  await assert.rejects(instance.open(signal))
  assert.equal(launch.mock.calls.length, 1)
})

for (const quit of [true, false]) {
  test(quit ? 'quitting aborts a slow spawn' : 'unloading waits without aborting the spawn', async (context) => {
    const entered = Promise.withResolvers<AbortSignal | undefined>()
    const completion = Promise.withResolvers<Awaited<ReturnType<Launch>>>()
    const instance = service(context, (input) => {
      entered.resolve(input.signal)
      return completion.promise
    })
    const runtime = new Runtime(instance.storage.home, () => instance)
    runtime.start(vi.fn())
    const signal = await entered.promise
    const closing = runtime.close(quit)
    try {
      assert.equal(signal?.aborted, quit)
    } finally {
      completion.reject(new Error('launch ended'))
      await closing
    }
  })
}
