/** Another connection's key on the released daemon: it reaches the agent's process, never a file, and never falls back. */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'vitest'
import { createHostClient } from '@getpaseo/client/node'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import { supplierMetadataKey, supplierPlugin, supplyMethod } from '../src/supplier-names.ts'
import { serverResources } from '../src/resources.ts'

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

const repository = join(import.meta.dirname, '../../../..')
const startMs = 90_000
const stopMs = 30_000
const key = 'sk-fixture-0123456789'
const address = 'http://127.0.0.1:9/fixture'

/** A command that writes down what it was started with and leaves. */
function recordingCommand(bin: string, log: string): void {
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo "2.1.353 (Claude Code)"; exit 0;; auth) echo '{"loggedIn": true}'; exit 0;; esac
case "$*" in *permission-prompt-tool*) echo "[$ANTHROPIC_BASE_URL][$ANTHROPIC_AUTH_TOKEN]" >> '${log}';; esac
exit 1
`, { mode: 0o700 })
}

/** @returns Files under a directory that contain the key. */
function filesWithKey(directory: string): string[] {
  const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  return files.map(entry => join(entry.parentPath, entry.name)).filter(path => readFileSync(path).includes(key))
}

test('a connection\'s environment reaches only its own Sessions, stays out of every file and is never replaced by the account', { timeout: startMs + stopMs }, async (context) => {
  const { root, env } = isolation(context)
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  const log = join(root, 'started.log')
  recordingCommand(env.PATH, log)
  const requireServer = createRequire(join(import.meta.dirname, '../package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const runtime = new PaseoRuntime({
    root: env.OA_DATA_ROOT, channel: 'alpha', installationId: 'suppliers', providers: { claude: {} },
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {},
    environment: { HOME: env.HOME, PATH: env.PATH, TMPDIR: env.TMPDIR, LANG: 'en_US.UTF-8' },
    timeoutMs: startMs, retries: 0, retryDelayMs: 0, report: () => {},
  })
  const lease = await runtime.acquire(AbortSignal.timeout(startMs))
  const { client } = lease
  try {
    const { workspace } = await client.openProject(env.OA_DOCUMENTS_DIRECTORY)
    assert.ok(workspace)
    const run = async (name: string, metadata: Record<string, string>) => {
      const agent = await client.createAgent({
        provider: 'claude', cwd: env.OA_DOCUMENTS_DIRECTORY, workspaceId: workspace.id, model: 'any', modeId: 'default', idempotencyKey: name, metadata,
      })
      await client.sendAgentMessage(agent.id, 'hi', { messageId: name, activeTurnBehavior: 'interrupt' })
      await client.waitForAgentUpsert(agent.id, ({ status }) => status === 'error', stopMs)
    }
    const relay = { [supplierMetadataKey]: 'relay' }
    await assert.rejects(run('early', relay), /This connection has no key/)
    assert.equal(existsSync(log), false)
    await client.invokePluginRpc(supplierPlugin, supplyMethod, {
      supplierId: 'relay', environment: { ANTHROPIC_BASE_URL: address, ANTHROPIC_AUTH_TOKEN: key },
    })
    await run('relay', relay)
    await run('own', {})
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [`[${address}][${key}]`, '[][]'])
    assert.deepEqual(filesWithKey(root), [log])
  } finally {
    lease.release()
    assert.deepEqual(await runtime.stop('quit', performance.now() + stopMs, AbortSignal.timeout(stopMs)), { kind: 'stopped' })
  }
  assert.deepEqual(filesWithKey(env.OA_DATA_ROOT), [])
})
