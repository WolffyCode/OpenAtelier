/** Real detached supervisor and worker, with a private HOME and no provider binaries on PATH except our two fixtures. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHostClient } from '@getpaseo/client/node'
import * as control from '@getpaseo/server/daemon-control'
import { test } from 'vitest'
import { failureMessages } from '../../src/kernel/diagnostics.ts'
import { Instance } from '../../src/kernel/instance.ts'
import { privateSupervisor } from '../../src/kernel/private-server.ts'
import { serverResources } from '../../src/kernel/resources.ts'
import { IdentityConflict } from '../../src/kernel/storage.ts'
import { desktop } from './fixture.ts'

const timeoutMs = 30_000
const fake = `#!/bin/sh
if [ "$LOGIN_SAMPLE" != present ] || [ -n "$OA_CHANNEL$DSH_HOME$PASEO_HOST" ]; then exit 2; fi
printf '%s\\n' "\${0##*/}" >> "$HOME/probes"
if [ "$1" = --version ]; then printf '1.2.3\\n'; exit 0; fi
exit 1
`

test('a new Host attaches, refuses a foreign owner and replaces only its own outdated supervisor', {
  timeout: timeoutMs * 5,
}, async (context) => {
  const installation = desktop(context)
  const { root, environment } = installation
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(environment.PATH, name), fake, { mode: 0o700, flag: 'wx' })
  }
  const entry = realpathSync(createRequire(import.meta.url).resolve('@getpaseo/server/daemon-control'))
  const server = serverResources(process.cwd(), pathToFileURL(entry).href)
  const supervisor = privateSupervisor(server.supervisor, server.version, root)
  const plugins = resolve(dirname(supervisor), '../server/builtin-plugins')
  assert.deepEqual(readdirSync(plugins), ['worktree-include'])
  const acquired: control.DaemonInstance[] = []
  const connections = new Set<ReturnType<typeof createHostClient>>()
  const deployment = {
    ...installation,
    environment: { ...environment, OA_CHANNEL: 'test', DSH_HOME: 'test' },
    command: process.execPath, executable: 'node' as const, timeoutMs, server,
    control: {
      ...control,
      startDaemonInstance(input: Parameters<typeof control.startDaemonInstance>[0]) {
        return control.startDaemonInstance({
          ...input,
          onAcquired(lock) {
            acquired.push(lock)
            console.info('test supervisor pid', lock.pid)
            input.onAcquired?.(lock)
          },
        })
      },
    },
    client(channel: string) {
      const client = createHostClient(channel, {
        clientId: randomUUID(), clientType: 'cli', reconnect: { enabled: true }, appVersion: server.version,
        connectTimeoutMs: timeoutMs,
      })
      connections.add(client)
      return client
    },
  }
  const instance = new Instance(deployment)
  const { home, record } = instance.storage
  const signal = new AbortController().signal
  try {
    const first = await instance.open(signal)
    assert.equal(first.lock.pid, acquired[0]?.pid)
    assert.equal(first.client.getLastServerInfoMessage()?.version, '0.22.4')
    assert.deepEqual((await first.client.getPluginCatalog()).map(plugin => plugin.id), ['worktree-include'])
    assert.deepEqual(await first.client.listPlugins(), [])
    await first.client.refreshProvidersSnapshot({ providers: ['claude', 'codex'] })
    const probes = readFileSync(join(root, 'probes'), 'utf8').trim().split('\n')
    assert.deepEqual([...new Set(probes)].sort(), ['claude', 'codex'])
    await first.client.patchDaemonConfig({ resumeOnStartup: true })
    await first.client.close()
    connections.delete(first.client)
    const log = readFileSync(join(home, 'daemon.log'), 'utf8')
    const omitted = log.split('\n').filter(line => line.includes('Failed to start built-in plugin'))
    assert.equal(omitted.length, 20)
    assert.deepEqual(failureMessages(omitted.join('\n')), [])
    const saved = readFileSync(join(home, 'config.json'), 'utf8')
    const next = new Instance(deployment)
    const attached = await next.open(signal)
    assert.equal(attached.lock.pid, first.lock.pid)
    assert.equal(acquired.length, 1)
    await attached.client.close()
    connections.delete(attached.client)
    const owner = next.storage.owner()
    assert.ok(owner)
    next.storage.save(first.lock, 'older')
    const foreign = new Instance({ ...deployment, installationId: 'other' })
    await assert.rejects(foreign.open(signal), IdentityConflict)
    await assert.rejects(foreign.stop(first.lock), IdentityConflict)
    assert.equal((await control.readDaemonInstance(home))?.pid, first.lock.pid)
    assert.ok(existsSync(record))
    await assert.rejects(next.open(signal, 'recover'), /different release/)
    assert.equal((await control.readDaemonInstance(home))?.pid, first.lock.pid)
    assert.equal(acquired.length, 1)
    const replacement = await next.open(signal)
    assert.equal(acquired.length, 2)
    assert.notEqual(replacement.lock.pid, first.lock.pid)
    assert.throws(() => process.kill(first.lock.pid, 0), { code: 'ESRCH' })
    assert.equal((await replacement.client.getDaemonConfig()).config.resumeOnStartup, true)
    assert.equal(readFileSync(join(home, 'config.json'), 'utf8'), saved)
    await assert.rejects(next.stop(first.lock), IdentityConflict)
    await replacement.client.close()
    connections.delete(replacement.client)
    await next.stop(replacement.lock)
    assert.equal(await control.readDaemonInstance(home), null)
    assert.throws(() => process.kill(replacement.lock.pid, 0), { code: 'ESRCH' })
  } finally {
    for (const client of connections) await client.close()
    const current = await control.readDaemonInstance(home)
    if (current && acquired.some(lock => control.isSameDaemonInstance(lock, current))) {
      await control.stopDaemonInstance(home, { instance: current, force: false, timeoutMs })
    }
  }
})
