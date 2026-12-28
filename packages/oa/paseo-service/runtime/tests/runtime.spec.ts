/** Exercise the original daemon and client with only local fixture commands. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { expect, test, vi, type TestContext } from 'vitest'
import { createPaseoRuntime, type PaseoRuntimeOptions } from '../src/index.ts'

function fixture(context: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-'))
  const workspacePath = join(root, 'project')
  const dataRoot = join(root, 'data')
  const home = join(dataRoot, 'paseo')
  const bin = join(root, 'bin')
  const decoy = join(root, '.paseo')
  for (const path of [workspacePath, dataRoot, bin, decoy]) mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(root, 'fixture'), '1')
  writeFileSync(join(decoy, 'config.json'), 'decoy')
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const options: PaseoRuntimeOptions = {
    dataRoot, workspacePath,
    providers: {
      sample: {
        enabled: true, extends: 'acp', label: 'Fixture',
        command: [process.execPath, join(import.meta.dirname, 'provider.mjs')],
        models: [{ id: 'test', label: 'Test' }],
      },
    },
    environment: {
      HOME: root, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: root,
      PASEO_HOME: decoy, PASEO_HOST: 'invalid', PASEO_LISTEN: 'invalid',
      NODE_OPTIONS: '--invalid', OA_PARENT_SENTINEL: 'present',
    },
  }
  context.onTestFinished(() => {
    expect(readFileSync(join(decoy, 'config.json'), 'utf8')).toBe('decoy')
    expect(existsSync(join(home, 'paseo.pid'))).toBe(false)
    rmSync(root, { recursive: true, force: true })
  })
  function runtime(changes: Partial<PaseoRuntimeOptions> = {}) {
    const service = createPaseoRuntime({ ...options, ...changes })
    context.onTestFinished(() => service.close())
    return service
  }
  return { runtime, root, home, workspacePath, decoy, options }
}

test('one private service, one workspace and one first prompt survive a client reconnect', async (context) => {
  const { runtime, home, workspacePath, root } = fixture(context)
  const service = runtime()
  const first = service.connect()
  expect(service.status).toBe('connecting')
  const controller = new AbortController()
  const cancelled = service.connect(controller.signal)
  controller.abort()
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  const [connection, other] = await Promise.all([first, service.connect()])
  expect(connection).toBe(other)
  expect(service.status).toBe('online')
  const { client, serverId, workspaceId, ended } = connection
  const lock = await readDaemonInstance(home)
  expect(lock?.serverId).toBe(serverId)
  expect(lock?.listen).toMatch(/^\/tmp\/oa-paseo-\w+\/daemon\.sock$/u)
  const settings = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))
  expect(settings).toMatchObject({
    pluginsEnabled: false,
    daemon: { listen: lock?.listen, relay: { enabled: false }, tools: { enabled: false }, usage: { enabled: false } },
    features: { webUi: { enabled: false } },
    agents: { providers: { claude: { enabled: false }, codex: { enabled: false } } },
  })
  expect(client.getLastServerInfoMessage()).toMatchObject({
    serverId, version: '0.22.4', features: {
      creationLifecycle: true, wholeTurnTimeline: true, timelineFreshnessCheck: true,
      ownedSubscriptions: true, agentRequestReceipts: true,
    },
  })
  expect((await client.fetchWorkspace(workspaceId))?.workspaceDirectory).toBe(workspacePath)
  expect((await client.fetchAgents()).entries).toHaveLength(0)
  expect((await client.getProvidersSnapshot({ cwd: workspacePath })).entries.map(item => item.provider)).toContain('sample')
  const competitor = runtime()
  await expect(competitor.connect()).rejects.toMatchObject({ code: 'oa:runtime.occupied' })
  await competitor.close()
  expect((await readDaemonInstance(home))?.pid).toBe(lock?.pid)
  const agentId = randomUUID()
  const initialPrompt = 'fixture  oa:demo  原文'
  const agent = await client.createAgent({
    provider: 'sample', model: 'test', cwd: workspacePath, workspaceId, agentId, initialPrompt,
    idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
  })
  expect(agent.id).toBe(agentId)
  const received = join(root, 'received')
  await vi.waitFor(() => expect(existsSync(received)).toBe(true), { timeout: 10_000 })
  await client.close()
  expect(ended.aborted).toBe(true)
  expect(service.status).toBe('offline')
  const next = await service.connect()
  expect(next.client).not.toBe(client)
  expect(next.workspaceId).toBe(workspaceId)
  expect(next.serverId).toBe(serverId)
  expect((await next.client.fetchAgent(agentId))?.agent.id).toBe(agentId)
  expect((await readDaemonInstance(home))?.pid).toBe(lock?.pid)
  expect(JSON.parse(readFileSync(received, 'utf8'))).toMatchObject({
    cwd: workspacePath, isolated: true, prompt: [{ type: 'text', text: initialPrompt }],
  })
  await Promise.all([service.close(), service.close()])
  expect(next.ended.aborted).toBe(true)
  expect(service.status).toBe('closed')
  await expect(service.connect()).rejects.toMatchObject({ code: 'oa:runtime.closed' })
  expect(await readDaemonInstance(home)).toBeNull()
  expect(existsSync(dirname(lock!.listen!))).toBe(false)
  expect(() => process.kill(lock!.pid, 0)).toThrow()
  const restarted = await runtime().connect()
  expect(restarted.serverId).toBe(serverId)
  expect(restarted.workspaceId).toBe(workspaceId)
  expect((await restarted.client.fetchAgent(agentId))?.agent.id).toBe(agentId)
}, 60_000)

test('rejects missing workspace, ambient credentials in config and a foreign home before launch', async (context) => {
  const { runtime, home, decoy, options } = fixture(context)
  await expect(runtime({ workspacePath: 'relative' }).connect()).rejects.toMatchObject({ code: 'oa:runtime.workspace' })
  await expect(runtime({ environment: {} }).connect()).rejects.toMatchObject({ code: 'oa:runtime.configuration' })
  await expect(runtime({ providers: { sample: { enabled: true, env: { SAMPLE: 'marker' } } } }).connect())
    .rejects.toMatchObject({ code: 'oa:runtime.configuration' })
  expect(existsSync(join(home, 'config.json'))).toBe(false)
  const other = join(options.dataRoot, 'other')
  mkdirSync(other, { mode: 0o700 })
  symlinkSync(decoy, join(other, 'paseo'))
  await expect(runtime({ dataRoot: other }).connect()).rejects.toMatchObject({ code: 'oa:runtime.identity' })
})

test('timeout and explicit close during startup both drain the owned process', async (context) => {
  const { runtime, home } = fixture(context)
  const slow = runtime({ timeoutMs: 1 })
  await expect(slow.connect()).rejects.toMatchObject({ code: 'oa:runtime.timeout' })
  expect(slow.status).toBe('offline')
  expect(await readDaemonInstance(home)).toBeNull()
  const service = runtime()
  const connecting = service.connect()
  await vi.waitFor(() => expect(existsSync(join(home, 'paseo.pid'))).toBe(true), { timeout: 5_000 })
  const closing = service.close()
  await expect(connecting).rejects.toMatchObject({ code: 'oa:runtime.closed' })
  await closing
  expect(await readDaemonInstance(home)).toBeNull()
}, 30_000)

test('two roots have distinct daemon, owner, listener, internal port and server identity', async (context) => {
  const left = fixture(context)
  const right = fixture(context)
  const a = left.runtime()
  const b = right.runtime()
  const [one, two] = await Promise.all([a.connect(), b.connect()])
  const l = await readDaemonInstance(left.home)
  const r = await readDaemonInstance(right.home)
  expect(l?.pid).not.toBe(r?.pid)
  expect(l?.ownerEndpoint).not.toBe(r?.ownerEndpoint)
  expect(l?.listen).not.toBe(r?.listen)
  expect(one.serverId).not.toBe(two.serverId)
  function ports(pid: number) {
    const lines = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], {
      encoding: 'utf8', env: { PATH: '/usr/sbin:/usr/bin:/bin' },
    }).split('\n').filter(line => line.startsWith('n'))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).toMatch(/^n127\.0\.0\.1:\d+$/u)
    return lines
  }
  const rightPorts = ports(r!.pid)
  for (const port of ports(l!.pid)) expect(rightPorts).not.toContain(port)
  await a.close()
  expect(await two.client.fetchWorkspace(two.workspaceId)).toBeTruthy()
  expect(two.ended.aborted).toBe(false)
  await b.close()
}, 60_000)

test('a foreign process record is never adopted, overwritten or signalled', async (context) => {
  const { runtime, home } = fixture(context)
  mkdirSync(home, { mode: 0o700 })
  const path = join(home, 'paseo.pid')
  const record = JSON.stringify({ pid: process.pid, uid: process.getuid?.(), startedAt: new Date().toISOString() })
  writeFileSync(path, record, { mode: 0o600 })
  const service = runtime()
  await expect(service.connect()).rejects.toMatchObject({ code: 'oa:runtime.occupied' })
  await service.close()
  expect(readFileSync(path, 'utf8')).toBe(record)
  expect(existsSync(join(home, 'config.json'))).toBe(false)
  rmSync(path)
})

test.for([
  ['version', 'oa:runtime.version'],
  ['identity', 'oa:runtime.identity'],
  ['capability', 'oa:runtime.capability'],
] as const)('refuses a mismatched %s on the original client handshake', { timeout: 30_000 }, async ([kind, code], context) => {
  const { runtime, home } = fixture(context)
  const original = DaemonClient.prototype.getLastServerInfoMessage
  const read = vi.spyOn(DaemonClient.prototype, 'getLastServerInfoMessage').mockImplementation(function (this: DaemonClient) {
    const hello = original.call(this)
    if (!hello) return hello
    if (kind === 'version') return { ...hello, version: '0.0.0' }
    if (kind === 'identity') return { ...hello, serverId: 'foreign' }
    return { ...hello, features: { ...hello.features, creationLifecycle: false } }
  })
  try {
    await expect(runtime().connect()).rejects.toMatchObject({ code })
    expect(await readDaemonInstance(home)).toBeNull()
  } finally {
    read.mockRestore()
  }
})

test('a failed workspace check during reconnect neither publishes the client nor stops the running service', async (context) => {
  const { runtime, home } = fixture(context)
  const service = runtime()
  const first = await service.connect()
  const pid = (await readDaemonInstance(home))?.pid
  await first.client.close()
  const fetch = DaemonClient.prototype.fetchWorkspace
  const lookup = vi.spyOn(DaemonClient.prototype, 'fetchWorkspace').mockImplementation(async function (this: DaemonClient, id) {
    const workspace = await fetch.call(this, id)
    return workspace && { ...workspace, workspaceDirectory: '/unrelated' }
  })
  try {
    await expect(service.connect()).rejects.toMatchObject({ code: 'oa:runtime.workspace' })
    expect(service.status).toBe('offline')
    expect((await readDaemonInstance(home))?.pid).toBe(pid)
  } finally {
    lookup.mockRestore()
  }
  expect((await service.connect()).workspaceId).toBe(first.workspaceId)
}, 30_000)

test('loss of the private daemon ends the connection and a subsequent connect starts one replacement', async (context) => {
  const { runtime, home } = fixture(context)
  const service = runtime()
  const connection = await service.connect()
  const owned = await readDaemonInstance(home)
  if (!owned || owned.serverId !== connection.serverId) throw new Error('Missing fixture supervisor')
  process.kill(owned.pid, 'SIGTERM')
  await vi.waitFor(() => {
    expect(connection.ended.aborted).toBe(true)
    expect(() => process.kill(owned.pid, 0)).toThrow()
  }, { timeout: 15_000 })
  expect(service.status).toBe('offline')
  const [first, second] = await Promise.all([service.connect(), service.connect()])
  expect(first).toBe(second)
  expect(first.serverId).toBe(connection.serverId)
  expect(first.workspaceId).toBe(connection.workspaceId)
  expect((await readDaemonInstance(home))?.pid).not.toBe(owned.pid)
}, 45_000)
