/** A Host can die between spawning the supervisor and its first onAcquired callback. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHostClient } from '@getpaseo/client/node'
import * as control from '@getpaseo/server/daemon-control'
import { test, vi } from 'vitest'
import { Instance } from '../../src/kernel/instance.ts'
import { ownDeployment, serverResources } from '../../src/kernel/resources.ts'
import { desktop } from './fixture.ts'

const timeoutMs = 30_000

for (const survives of [true, false]) {
  test(`a supervisor unclaimed at Host crash is ${survives ? 'adopted' : 'replaced after it dies'}`, { timeout: 90_000 }, async (context) => {
    const installation = desktop(context)
    for (const name of ['claude', 'codex']) {
      writeFileSync(join(installation.environment.PATH, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    }
    const server = serverResources(ownDeployment())
    const acquired: control.DaemonInstance[] = []
    const deployment = {
      ...installation, command: process.execPath, executable: 'node' as const, server, timeoutMs,
      client: (channel: string) => createHostClient(channel, { clientId: randomUUID() }),
      control: {
        ...control,
        async startDaemonInstance(input: Parameters<typeof control.startDaemonInstance>[0]) {
          const first = acquired.length === 0
          const result = await control.startDaemonInstance({
            ...input,
            onAcquired(lock) {
              acquired.push(lock)
              console.info('test supervisor pid', lock.pid)
              if (!first) input.onAcquired?.(lock)
            },
            onReady(lock) {
              if (!first) input.onReady?.(lock)
            },
          })
          if (first) throw new Error('Host lost before ownership callback')
          return result
        },
      },
    }
    const start = new Instance(deployment)
    const { home } = start.storage
    const signal = AbortSignal.timeout(70_000)
    try {
      await assert.rejects(start.open(signal), /Host lost/)
      const first = acquired[0]
      assert.ok(first)
      if (!survives) {
        process.kill(first.pid, 'SIGKILL')
        await vi.waitFor(async () => { assert.equal(await control.readDaemonInstance(home), null) }, { timeout: timeoutMs })
      }
      const next = new Instance(deployment)
      const { client, lock } = await next.open(signal)
      try {
        assert.equal(control.isSameDaemonInstance(first, lock), survives)
        assert.equal(next.storage.checkOwnership(lock).serverId, client.getLastServerInfoMessage()?.serverId)
        assert.equal(acquired.length, survives ? 1 : 2)
      } finally {
        await client.close()
      }
    } finally {
      const current = await control.readDaemonInstance(home)
      if (current && acquired.some(lock => control.isSameDaemonInstance(lock, current))) {
        await control.stopDaemonInstance(home, { instance: current, timeoutMs })
      }
    }
  })
}
