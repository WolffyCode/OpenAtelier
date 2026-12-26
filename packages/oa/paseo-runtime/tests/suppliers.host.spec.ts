/** Another connection's key on the released daemon: it reaches the agent's process, never a file, and never falls back. */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext, vi } from 'vitest'
import { createHostClient } from '@getpaseo/client/node'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import {
  connectMethod, holdMethod, launchMetadataKey, prepareMethod, releaseMethod, renewMethod, sessionMetadataKey,
  storeProvider, supplierMetadataKey, supplierPlugin, supplyMethod,
} from '../src/supplier-names.ts'
import { serverResources } from '../src/resources.ts'

type Control = ConstructorParameters<typeof PaseoRuntime>[0]['control']

const repository = join(import.meta.dirname, '../../../..')
const startMs = 90_000
const stopMs = 30_000
const key = 'sk-fixture-0123456789'
const address = 'http://127.0.0.1:9/fixture'

/** The user's own account, which takes nothing. */
const ownAccount = {
  provider: 'claude', supplierId: 'official', label: 'Own', isOffered: true, starts: { usual: { environment: {}, arguments: [] }, byModel: {} },
}

/** A command that writes down what it was started with and leaves.
 * @param bin Directory the daemon finds it in.
 * @param log Where the connection goes.
 * @param more Where its arguments go, one per line, and the first line it is sent.
 */
function recordingCommand(bin: string, log: string, more: string): void {
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo "2.1.353 (Claude Code)"; exit 0;; esac
case "$*" in *permission-prompt-tool*)
  echo "[$ANTHROPIC_BASE_URL][$ANTHROPIC_AUTH_TOKEN]" >> '${log}'
  for argument in "$@"; do printf '%s\\n' "$argument" >> '${more}.arguments'; done
  /usr/bin/head -n 1 >> '${more}.input';;
esac
exit 1
`, { mode: 0o700 })
}

/** @returns Whether a file holds the key. One the daemon replaced meanwhile does not. */
function holdsKey(path: string): boolean {
  try {
    return readFileSync(path).includes(key)
  } catch (error) {
    if (existsSync(path)) throw error
    return false
  }
}

/** @returns Files under a directory that contain the key. */
function filesWithKey(directory: string): string[] {
  const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  return files.map(entry => join(entry.parentPath, entry.name)).filter(holdsKey)
}

/** A daemon with the recording command, and a way to create a Session there and have it start. */
async function daemon(context: TestContext, installationId: string, record: (bin: string, root: string) => void) {
  const { root, env } = isolation(context)
  writeFileSync(join(env.OA_DATA_ROOT, 'oa-root.json'), JSON.stringify({ formatVersion: 1, channel: 'alpha' }), { mode: 0o600 })
  record(env.PATH, root)
  const requireServer = createRequire(join(import.meta.dirname, '../package.json'))
  const controlUrl = pathToFileURL(requireServer.resolve('@getpaseo/server/daemon-control')).href
  const control = (await import(controlUrl)) as Control
  const runtime = new PaseoRuntime({
    root: env.OA_DATA_ROOT, channel: 'alpha', installationId, providers: { claude: {} },
    control, client: createHostClient, server: serverResources(repository, controlUrl),
    command: process.execPath, executable: 'node', stopLater: () => {}, processStartedAt: async () => undefined,
    environment: { HOME: env.HOME, PATH: env.PATH, TMPDIR: env.TMPDIR, LANG: 'en_US.UTF-8' },
    timeoutMs: startMs, retries: 0, retryDelayMs: 0, report: () => {},
  })
  const lease = await runtime.acquire(AbortSignal.timeout(startMs))
  const { client } = lease
  const run = async (name: string, more: NonNullable<Parameters<typeof client.createAgent>[0]['metadata']>, provider = 'claude') => {
    const metadata = provider === 'claude' ? { [sessionMetadataKey]: name, ...more } : more
    const { workspace } = await client.openProject(env.OA_DOCUMENTS_DIRECTORY)
    assert.ok(workspace)
    const agent = await client.createAgent({
      provider, cwd: env.OA_DOCUMENTS_DIRECTORY, workspaceId: workspace.id, model: 'any', modeId: 'default', idempotencyKey: name, metadata,
    })
    await client.sendAgentMessage(agent.id, 'hi', { messageId: name, activeTurnBehavior: 'interrupt' })
    await client.waitForAgentUpsert(agent.id, ({ status }) => status === 'error', stopMs)
  }
  const stop = async () => {
    lease.release()
    assert.deepEqual(await runtime.stop('quit', performance.now() + stopMs, AbortSignal.timeout(stopMs)), { kind: 'stopped' })
  }
  return { root, env, runtime, client, run, stop }
}

test('a connection\'s environment reaches only its own Sessions, stays out of every file and is never replaced by the account', { timeout: startMs + stopMs }, async (context) => {
  let log = ''
  const { root, env, runtime, client, run, stop } = await daemon(context, 'suppliers', (bin, place) => {
    log = join(place, 'started.log')
    recordingCommand(bin, log, join(place, 'started'))
  })
  try {
    const relay = { [supplierMetadataKey]: 'relay' }
    await assert.rejects(run('early', relay), /This connection has no key/)
    assert.equal(existsSync(log), false)
    await client.invokePluginRpc(supplierPlugin, supplyMethod, {
      provider: 'claude', supplierId: 'relay', environment: { ANTHROPIC_BASE_URL: address, ANTHROPIC_AUTH_TOKEN: key },
    })
    await run('relay', relay)
    await client.invokePluginRpc(supplierPlugin, connectMethod, { base: 'claude', connections: [ownAccount] })
    await run('own', {})
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [`[${address}][${key}]`, '[][]'])
    // One the daemon creates itself, as an agent has it do, goes by the provider it is created on.
    const provider = storeProvider('claude', {}, 'relay')
    await runtime.setConnections('claude', [{ places: {}, supplierId: 'relay', label: 'Relay', description: '', models: [{ id: 'any', label: 'Any' }] }])
    await assert.rejects(run('unknown', {}, provider), /does not offer the provider/)
    const starts = { usual: { environment: { ANTHROPIC_BASE_URL: address, ANTHROPIC_AUTH_TOKEN: key }, arguments: [] }, byModel: {} }
    const connection = { provider, supplierId: 'relay', label: 'Relay', isOffered: true, starts }
    await client.invokePluginRpc(supplierPlugin, connectMethod, { base: 'claude', connections: [ownAccount, connection] })
    await run('native', {}, provider)
    assert.equal(readFileSync(log, 'utf8').trim().split('\n').at(-1), `[${address}][${key}]`)
    assert.deepEqual(filesWithKey(root), [log])
  } finally { await stop() }
  assert.deepEqual(filesWithKey(env.OA_DATA_ROOT), [])
})

test('a connection\'s own command is started with the daemon\'s arguments in place of the agent\'s, and nothing is without it', { timeout: startMs + stopMs }, async (context) => {
  let started = ''
  let other = ''
  const { env, client, run, stop } = await daemon(context, 'commands', (bin, place) => {
    started = join(place, 'started')
    recordingCommand(bin, join(place, 'started.log'), started)
    other = join(place, "it's another")
    writeFileSync(other, `#!/bin/sh\nprintf '%s\\n' "$CLAUDE_CONFIG_DIR" "$@" >> '${started}.other'\nexit 1\n`, { mode: 0o700 })
  })
  try {
    const work = { [supplierMetadataKey]: 'work', [sessionMetadataKey]: 'one', [launchMetadataKey]: {} }
    await assert.rejects(run('early', work), /What this Session brings is not known/)
    await client.invokePluginRpc(supplierPlugin, supplyMethod, {
      provider: 'claude', supplierId: 'work', environment: { CLAUDE_CONFIG_DIR: '/accounts/7' }, command: [other, '--org', "7's", 'cli'],
    })
    await client.observePluginRpc(supplierPlugin, holdMethod, { holdId: 'h1' }, { signal: AbortSignal.timeout(startMs) }).ready
    await client.invokePluginRpc(supplierPlugin, prepareMethod, {
      sessionId: 'one', provider: 'claude', supplierId: 'work', requestId: 'r1', holdId: 'h1', forMs: 60_000, arguments: ['--add-dir=/more'], instructions: '', mcpServers: {},
    })
    await run('work', work)
    const given = readFileSync(`${started}.other`, 'utf8').trim().split('\n')
    assert.deepEqual(given.slice(0, 4), ['/accounts/7', '--org', "7's", 'cli'])
    assert.ok(given[4]?.startsWith('--'), 'the command the daemon found is gone')
    assert.equal(given.at(-1), '--add-dir=/more')
    assert.ok(given.includes('--permission-mode=default') && given.includes('--permission-prompt-tool=stdio'))
    assert.equal(existsSync(`${started}.arguments`), false)
    // One taken over is opened before it has metadata, so it is refused without the connection its label names.
    const { workspace } = await client.openProject(env.OA_DOCUMENTS_DIRECTORY)
    assert.ok(workspace)
    const importing = client.importAgent({
      providerId: 'claude', providerHandleId: '11111111-aaaa-4aaa-8aaa-bbbbbbbbbbbb', cwd: env.OA_DOCUMENTS_DIRECTORY,
      workspaceId: workspace.id, labels: { [supplierMetadataKey]: 'unknown' },
    })
    await assert.rejects(importing, /This connection has no key/)
  } finally { await stop() }
})

test('what a Session brings reaches its agent only, a server\'s key stays out of every file and argument, and nothing starts without it', { timeout: startMs + stopMs }, async (context) => {
  let started = ''
  const { root, env, client, run, stop } = await daemon(context, 'launches', (bin, place) => {
    started = join(place, 'started')
    recordingCommand(bin, join(place, 'started.log'), started)
  })
  const brought = (sessionId: string) => ({ [sessionMetadataKey]: sessionId, [launchMetadataKey]: { instructions: true } })
  try {
    await client.invokePluginRpc(supplierPlugin, connectMethod, { base: 'claude', connections: [ownAccount] })
    await assert.rejects(run('early', brought('one')), /What this Session brings is not known/)
    assert.equal(existsSync(`${started}.arguments`), false)
    const holding = new AbortController()
    await client.observePluginRpc(supplierPlugin, holdMethod, { holdId: 'h1' }, { signal: holding.signal }).ready
    const hand = (requestId: string, more: Record<string, unknown> = {}) => client.invokePluginRpc(supplierPlugin, prepareMethod, {
      sessionId: 'one', provider: 'claude', supplierId: 'official', requestId, holdId: 'h1', forMs: 60_000,
      arguments: ["--plugin-dir=/it's $HOME/kit", '--add-dir=/more'], instructions: 'Be brief.',
      mcpServers: { docs: { type: 'http', url: address, headers: { Authorization: key } } }, ...more,
    })
    await assert.rejects(hand('r0', { holdId: 'nobody' }), /holds nothing/)
    await hand('r1')
    await run('one', brought('one'))
    // Within the request the Session may be opened again, and another request's end leaves it its own.
    await hand('r2')
    await client.invokePluginRpc(supplierPlugin, releaseMethod, { sessionId: 'one', requestId: 'r1' })
    await run('again', brought('one'))
    await client.invokePluginRpc(supplierPlugin, releaseMethod, { sessionId: 'one', requestId: 'r2' })
    await assert.rejects(run('after', brought('one')), /What this Session brings is not known/)
    // What is not renewed holds no longer than it was given for.
    await hand('r3', { forMs: 200 })
    await new Promise(resolve => setTimeout(resolve, 400))
    await assert.rejects(run('late', brought('one')), /What this Session brings is not known/)
    // A request that still runs keeps its own by renewing it.
    await hand('r5', { forMs: 300 })
    await new Promise(resolve => setTimeout(resolve, 150))
    await client.invokePluginRpc(supplierPlugin, renewMethod, { sessionId: 'one', requestId: 'r5', forMs: 60_000 })
    await new Promise(resolve => setTimeout(resolve, 300))
    await run('renewed', brought('one'))
    await client.invokePluginRpc(supplierPlugin, releaseMethod, { sessionId: 'one', requestId: 'r5' })
    // What a connection handed over goes with it.
    await hand('r4')
    holding.abort()
    await vi.waitFor(() => assert.rejects(run(`gone-${Math.random()}`, brought('one')), /What this Session brings is not known/), { timeout: 10_000 })
    const given = readFileSync(`${started}.arguments`, 'utf8').trim().split('\n')
    assert.deepEqual(given.slice(-2), ["--plugin-dir=/it's $HOME/kit", '--add-dir=/more'])
    assert.ok(!given.some(argument => argument.includes(key)))
    const input = readFileSync(`${started}.input`, 'utf8')
    assert.ok(input.includes(key) && input.includes('Be brief.'), 'the agent got the server and the instructions')
    assert.deepEqual(filesWithKey(root), [`${started}.input`])
    await run('own', {})
    assert.ok(!readFileSync(`${started}.arguments`, 'utf8').trim().split('\n').slice(given.length).some(argument => argument.startsWith('--plugin-dir')))
  } finally { await stop() }
  assert.deepEqual(filesWithKey(env.OA_DATA_ROOT), [])
})
