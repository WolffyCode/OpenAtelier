/** Exercise the original daemon and client with only local fixture commands. */
import { execFileSync, fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import { readDaemonInstance } from '@getpaseo/server/daemon-control'
import { expect, test, vi, type TestContext } from 'vitest'
import { createPaseoRuntime, lockBackend, type PaseoRuntimeOptions } from '../src/index.ts'
import { claimFile, releaseLease, secure } from '../src/lease.ts'
import { localHost, type FixtureSettings } from './host.ts'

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
  const options: FixtureSettings = {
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
      LOGIN_KEY: 'preserved',
    },
  }
  context.onTestFinished(() => {
    expect(readFileSync(join(decoy, 'config.json'), 'utf8')).toBe('decoy')
    expect(existsSync(join(home, 'paseo.pid'))).toBe(false)
    rmSync(root, { recursive: true, force: true })
  })
  function runtime(changes: Partial<PaseoRuntimeOptions & FixtureSettings> = {}) {
    const settings = { ...options, ...changes }
    const { environment, providers, ...rest } = settings
    const service = createPaseoRuntime({
      host: localHost(settings.dataRoot), launch: async () => ({ environment, agents: { providers } }), ...rest,
    })
    context.onTestFinished(() => service.close())
    return service
  }
  return { runtime, root, home, workspacePath, decoy, options }
}

test('several clients asking for the default workspace at once get the same one', async (context) => {
  const { runtime, workspacePath } = fixture(context)
  const service = runtime()
  const connections = await Promise.all(Array.from({ length: 4 }, () => service.connect(undefined, new AbortController().signal)))
  const workspaces = await Promise.all(connections.map(connection => connection.workspace()))
  expect(new Set(workspaces.map(({ id }) => id)).size).toBe(1)
  expect(workspaces.every(({ cwd }) => cwd === workspacePath)).toBe(true)
  const { client } = connections[0]!
  expect((await client.fetchWorkspaces()).entries).toHaveLength(1)
}, 30_000)

test('a default folder that cannot be used affects nothing but the default workspace, until it can', async (context) => {
  const { runtime, options, root, workspacePath } = fixture(context)
  const misplaced = runtime({ workspacePath: join(options.dataRoot, 'run') })
  await expect((await misplaced.connect()).workspace()).rejects.toMatchObject({ code: 'oa:runtime.workspace' })
  await misplaced.close()
  const connection = await runtime().connect()
  const { client } = connection
  const { id } = await connection.workspace()
  const parked = join(root, 'parked')
  renameSync(workspacePath, parked)
  const unusable = { code: 'oa:runtime.workspace' }
  await expect(connection.workspace()).rejects.toMatchObject(unusable)
  writeFileSync(workspacePath, '')
  await expect(connection.workspace()).rejects.toMatchObject(unusable)
  rmSync(workspacePath)
  symlinkSync(parked, workspacePath)
  await expect(connection.workspace()).rejects.toMatchObject(unusable)
  rmSync(workspacePath)
  renameSync(parked, workspacePath)
  chmodSync(workspacePath, 0o200)
  await expect(connection.workspace()).rejects.toMatchObject(unusable)
  chmodSync(workspacePath, 0o700)
  expect(await connection.workspace()).toEqual({ id, cwd: workspacePath })
  expect(client.isConnected).toBe(true)
}, 30_000)

test('only callers using the daemon open clients and each caller owns its disconnect', async (context) => {
  const { runtime, home } = fixture(context)
  const service = runtime()
  const connect = vi.spyOn(DaemonClient.prototype, 'connect')
  try {
    await service.start()
    const pid = (await readDaemonInstance(home))?.pid
    expect(pid).toBeTruthy()
    expect(connect).not.toHaveBeenCalled()
    const a = new AbortController()
    const b = new AbortController()
    const [first, again, other] = await Promise.all([a, a, b].map(owner => service.connect(undefined, owner.signal)))
    if (!first || !other) throw new Error('Missing client')
    expect(again).toBe(first)
    expect(first.client).not.toBe(other.client)
    expect(await first.workspace()).toEqual(await other.workspace())
    expect(connect).toHaveBeenCalledTimes(2)
    await first.client.close()
    expect(first.ended.aborted).toBe(true)
    expect(other.ended.aborted).toBe(false)
    expect((await other.client.fetchAgents()).entries).toEqual([])
    const next = await service.connect(undefined, a.signal)
    expect(next.client).not.toBe(first.client)
    a.abort()
    expect(next.ended.aborted).toBe(true)
    for (let index = 0; index < 50; index++) {
      const tab = new AbortController()
      const connection = await service.connect(undefined, tab.signal)
      expect(connection.client.isConnected).toBe(true)
      tab.abort()
      expect(connection.ended.aborted).toBe(true)
      expect(connection.client.isConnected).toBe(false)
    }
    expect(await service.connect(undefined, b.signal)).toBe(other)
    expect((await other.client.fetchAgents()).entries).toEqual([])
    expect((await readDaemonInstance(home))?.pid).toBe(pid)
    b.abort()
    expect(service.status).toBe('offline')
  } finally {
    connect.mockRestore()
  }
}, 30_000)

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
  const { client, serverId, ended } = connection
  const { id: workspaceId } = await connection.workspace()
  const lock = await readDaemonInstance(home)
  expect(lock?.serverId).toBe(serverId)
  expect(lock?.listen).toMatch(/^\/tmp\/oa-paseo-\w+\/daemon\.sock$/u)
  const settings = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))
  expect(settings).toMatchObject({
    pluginsEnabled: false,
    daemon: {
      listen: lock?.listen, relay: { enabled: false }, enableTerminalAgentHooks: false,
      tools: { enabled: true, groups: { orchestration: true, schedules: true, changeRequests: true, browser: true } },
    },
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
  const competitor = runtime({ timeoutMs: 200 })
  await expect(competitor.connect()).rejects.toMatchObject({ code: 'oa:runtime.timeout' })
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
  expect((await next.workspace()).id).toBe(workspaceId)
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
  expect((await restarted.workspace()).id).toBe(workspaceId)
  expect((await restarted.client.fetchAgent(agentId))?.agent.id).toBe(agentId)
}, 60_000)

test('a fresh start replaces the entire private file and clears an interrupted write', async (context) => {
  const { runtime, home, options } = fixture(context)
  const first = runtime()
  await first.start()
  await first.close()
  const path = join(home, 'config.json')
  const pending = join(home, '.oa-config.pending')
  const old = readFileSync(path)
  const inode = lstatSync(path).ino
  writeFileSync(pending, old.subarray(0, old.length / 2), { flag: 'wx', mode: 0o600 })
  expect(readFileSync(path).equals(old)).toBe(true)
  const next = runtime({ providers: { replacement: options.providers.sample! },
    environment: { ...options.environment, XDG_RUNTIME_DIR: options.environment.HOME! } })
  await next.start()
  expect(lstatSync(path).ino).not.toBe(inode)
  expect(lstatSync(path).mode & 0o777).toBe(0o600)
  expect(existsSync(pending)).toBe(false)
  const persisted = JSON.parse(readFileSync(path, 'utf8'))
  expect(persisted.agents.providers.sample).toBeUndefined()
  expect(persisted.agents.providers.replacement.enabled).toBe(true)
  const lease = JSON.parse(readFileSync(join(options.dataRoot, 'paseo.lock'), 'utf8'))
  expect(dirname(lease.stage.ownerEndpoint)).toBe(join(options.environment.HOME!, 'paseo'))
  await next.close()
}, 45000)

test('rejects ambient credentials in config and a foreign home before launch', async (context) => {
  const { runtime, home, decoy, options } = fixture(context)
  await expect(runtime({ environment: {} }).connect()).rejects.toMatchObject({ code: 'oa:runtime.configuration' })
  await expect(runtime({ providers: { sample: { enabled: true, env: { SAMPLE: 'marker' } } } }).connect())
    .rejects.toMatchObject({ code: 'oa:runtime.configuration' })
  expect(existsSync(join(home, 'config.json'))).toBe(false)
  const other = join(options.dataRoot, 'other')
  mkdirSync(other, { mode: 0o700 })
  symlinkSync(decoy, join(other, 'paseo'))
  await expect(runtime({ dataRoot: other }).connect()).rejects.toMatchObject({ code: 'oa:runtime.identity' })
})

test('the shared login wait is outside the service deadline and can be interrupted by shutdown', async (context) => {
  const { runtime, home } = fixture(context)
  const pending = Promise.withResolvers<never>()
  const launch = vi.fn(() => pending.promise)
  const service = runtime({ timeoutMs: 30, launch })
  const results = Promise.allSettled([service.start(), service.connect()])
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce())
  await new Promise(resolve => setTimeout(resolve, 70))
  expect(service.status).toBe('connecting')
  await service.close()
  for (const result of await results) {
    expect(result).toMatchObject({ status: 'rejected', reason: { code: 'oa:runtime.closed' } })
  }
  expect(launch).toHaveBeenCalledOnce()
  expect(existsSync(join(home, 'config.json'))).toBe(false)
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
  const { id: workspaceId } = await two.workspace()
  await a.close()
  expect(await two.client.fetchWorkspace(workspaceId)).toBeTruthy()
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
    const service = runtime()
    await expect(service.connect()).rejects.toMatchObject({ code })
    expect(service.status).toBe('offline')
    await service.close()
    expect(await readDaemonInstance(home)).toBeNull()
  } finally {
    read.mockRestore()
  }
})

test('loss of the private daemon ends the connection and a subsequent connect starts one replacement', async (context) => {
  const { runtime, home } = fixture(context)
  const service = runtime()
  const connection = await service.connect()
  const { id: workspaceId } = await connection.workspace()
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
  expect((await first.workspace()).id).toBe(workspaceId)
  expect((await readDaemonInstance(home))?.pid).not.toBe(owned.pid)
}, 45_000)

function stopped(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

function retireTestStage(context: TestContext, stage: string, pid: number) {
  const original = lstatSync(stage, { bigint: true })
  context.onTestFinished(() => {
    const current = lstatSync(stage, { bigint: true, throwIfNoEntry: false })
    if (!current) return
    expect(stopped(pid)).toBe(true)
    expect(current.dev === original.dev && current.ino === original.ino && current.isDirectory()).toBe(true)
    rmSync(stage, { recursive: true })
  })
}

async function application(context: TestContext, active = false) {
  const { root, options, home, runtime } = fixture(context)
  if (active) writeFileSync(join(root, 'hold'), '1')
  const host = fork(join(import.meta.dirname, 'application.ts'), {
    cwd: root, env: { HOME: root, TMPDIR: root, PATH: options.environment.PATH },
    execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const exited = new Promise<void>((resolve) => { host.once('close', () => resolve()) })
  context.onTestFinished(async () => {
    if (host.connected) host.disconnect()
    await exited
  })
  const ready = new Promise<{ serverId: string; workspaceId: string; agentId: string }>((resolve, reject) => {
    host.once('message', resolve)
    host.once('error', reject)
    host.once('exit', () => reject(new Error('Fixture application stopped before startup')))
  })
  host.send(options)
  const first = await ready
  const owner = await readDaemonInstance(home)
  if (!owner?.listen || owner.serverId !== first.serverId) throw new Error('Missing fixture daemon')
  const stage = dirname(owner.listen)
  retireTestStage(context, stage, owner.pid)
  const received = join(root, 'received')
  await vi.waitFor(() => expect(existsSync(received)).toBe(true), { timeout: 10_000 })
  const provider = JSON.parse(readFileSync(received, 'utf8')).pid
  expect(Number.isSafeInteger(provider) && provider > 1).toBe(true)
  expect(stopped(provider)).toBe(false)
  const lease = join(options.dataRoot, 'paseo.lock')
  async function finish(kill = true) {
    if (kill) expect(host.kill('SIGKILL')).toBe(true)
    else host.send('oa:test.close')
    await exited
    await vi.waitFor(() => {
      expect(stopped(owner!.pid)).toBe(true)
      expect(stopped(provider)).toBe(true)
    }, { timeout: 15_000 })
    expect(existsSync(join(home, 'paseo.pid'))).toBe(false)
  }
  return { first, owner, stage, lease, killParent: finish, runtime, host, options }
}

test('after SIGKILL of the backend the worker releases its lock without removing the file', async (context) => {
  const { first, owner, stage, lease, killParent, runtime } = await application(context)
  const competitor = runtime({ timeoutMs: 200 })
  await expect(competitor.connect()).rejects.toMatchObject({ code: 'oa:runtime.timeout' })
  await competitor.close()
  expect(stopped(owner.pid)).toBe(false)
  await killParent()
  expect(existsSync(lease)).toBe(true)
  expect(JSON.parse(readFileSync(lease, 'utf8')).pid).toBe(owner.pid)
  expect(existsSync(stage)).toBe(false)
  const reopened = await runtime().connect()
  expect(reopened.serverId).toBe(first.serverId)
  expect((await reopened.workspace()).id).toBe(first.workspaceId)
  expect((await reopened.client.fetchAgent(first.agentId))?.agent.id).toBe(first.agentId)
}, 45_000)

test('after parent loss a replaced lease with identical contents survives', async (context) => {
  const { lease, killParent, runtime, stage, first } = await application(context)
  const contents = readFileSync(lease)
  renameSync(lease, lease + '.original')
  writeFileSync(lease, contents, { mode: 0o600, flag: 'wx' })
  await killParent()
  expect(readFileSync(lease).equals(contents)).toBe(true)
  const saved = lstatSync(stage, { bigint: true })
  const next = await runtime().connect()
  expect(next.serverId).toBe(first.serverId)
  expect((await next.client.fetchAgent(first.agentId))?.agent.id).toBe(first.agentId)
  expect(lstatSync(stage, { bigint: true }).ino).toBe(saved.ino)
}, 45_000)

test.for(['legacy', 'truncated'] as const)('a %s lock record cannot prevent startup or leak its contents', { timeout: 30_000 }, async (kind, context) => {
  const { runtime, options } = fixture(context)
  const lock = join(options.dataRoot, 'paseo.lock')
  writeFileSync(lock, kind === 'legacy' ? randomUUID() : '{"private":"' + randomUUID(), { mode: 0o600 })
  const inode = lstatSync(lock).ino
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const { client } = await runtime().connect()
    expect((await client.fetchAgents()).entries).toEqual([])
    expect(lstatSync(lock).ino).toBe(inode)
    expect(warning.mock.calls).toEqual([['无法解析上次的 Paseo 锁记录，保留原临时目录。']])
  } finally { warning.mockRestore() }
})

test('SIGKILL of only the daemon permits its owning parent to reconnect without adopting another process', async (context) => {
  const { runtime, home } = fixture(context)
  const service = runtime()
  const first = await service.connect()
  const owner = await readDaemonInstance(home)
  if (!owner?.listen || owner.serverId !== first.serverId) throw new Error('Missing fixture daemon')
  process.kill(owner.pid, 'SIGKILL')
  await vi.waitFor(() => {
    expect(first.ended.aborted).toBe(true)
    expect(stopped(owner.pid)).toBe(true)
  })
  const second = await service.connect()
  expect(existsSync(dirname(owner.listen))).toBe(false)
  expect(second.serverId).toBe(first.serverId)
  expect((await readDaemonInstance(home))?.pid).not.toBe(owner.pid)
}, 45_000)

test('closing after the daemon was killed leaves a substituted PID file alone', async (context) => {
  const { options, home, runtime } = fixture(context)
  const service = runtime()
  const first = await service.connect()
  const owner = await readDaemonInstance(home)
  if (!owner?.listen || owner.serverId !== first.serverId) throw new Error('Missing fixture daemon')
  retireTestStage(context, dirname(owner.listen), owner.pid)
  const file = join(home, 'paseo.pid')
  const contents = readFileSync(file)
  renameSync(file, file + '.original')
  writeFileSync(file, contents, { mode: 0o600, flag: 'wx' })
  process.kill(owner.pid, 'SIGKILL')
  await vi.waitFor(() => expect(stopped(owner.pid)).toBe(true))
  await service.close()
  expect(readFileSync(file).equals(contents)).toBe(true)
  expect(existsSync(join(options.dataRoot, 'paseo.lock'))).toBe(true)
  rmSync(file)
}, 30_000)

test('a replaced temporary directory prevents lease release and keeps its contents', (context) => {
  const { root } = fixture(context)
  const directory = mkdtempSync(join(root, 'stage-'))
  const lock = join(root, 'paseo.lock')
  const claim = claimFile(lock, randomUUID())
  const lease = {
    root, rootIdentity: secure(root, 'directory'), lock: claim.identity,
    stage: { directory, identity: secure(directory, 'directory'), ownerEndpoint: join(directory, 'paseo/owner.sock') },
  }
  renameSync(directory, directory + '.original')
  mkdirSync(directory, { mode: 0o700 })
  const marker = join(directory, 'foreign')
  writeFileSync(marker, 'preserve')
  expect(() => releaseLease(lease)).toThrow('oa:runtime.identity')
  expect(readFileSync(marker, 'utf8')).toBe('preserve')
  expect(readFileSync(lock, 'utf8')).toBe(claim.contents)
})

async function peerAt(path: string) {
  const peer = createServer(socket => socket.end('fixture'))
  await new Promise<void>((resolve, reject) => {
    peer.once('error', reject)
    peer.listen(path, () => resolve())
  })
  chmodSync(path, 0o600)
  return peer
}

function dial(path: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection(path)
    let message = ''
    socket.setEncoding('utf8')
    socket.on('data', (part) => { message += part })
    socket.once('error', reject)
    socket.once('end', () => resolve(message))
  })
}

test.for(['directory', 'main', 'owner'] as const)(
  'daemon shutdown leaves a replacement at the %s path reachable', { timeout: 45_000 }, async (kind, context) => {
    const { owner, stage, lease, killParent, host } = await application(context, kind !== 'main')
    const main = owner.listen!
    const endpoint = owner.ownerEndpoint!
    const saved = stage + '.original'
    if (kind === 'directory') {
      expect(existsSync(saved)).toBe(false)
      renameSync(stage, saved)
      mkdirSync(stage, { mode: 0o700 })
      renameSync(endpoint, endpoint + '-original')
      const replacement = lstatSync(stage, { bigint: true })
      writeFileSync(endpoint, 'preserve', { flag: 'wx', mode: 0o600 })
      context.onTestFinished(() => {
        expect(stopped(owner.pid)).toBe(true)
        expect(lstatSync(stage, { bigint: true }).ino).toBe(replacement.ino)
        rmSync(stage, { recursive: true })
        renameSync(saved, stage)
      })
    }
    const target = kind === 'owner' ? endpoint : main
    if (kind !== 'directory') renameSync(target, target + '.old')
    const peer = await peerAt(target)
    context.onTestFinished(() => new Promise<void>((resolve) => { peer.close(() => resolve()) }))
    expect(await dial(target)).toBe('fixture')
    await killParent(kind === 'directory')
    expect(await dial(target)).toBe('fixture')
    if (kind === 'directory') expect(readFileSync(endpoint, 'utf8')).toBe('preserve')
    else expect(host.exitCode).toBe(0)
    expect(existsSync(lease)).toBe(true)
  },
)

test('closing after the daemon was killed leaves a new file at its address alone', async (context) => {
  const { options, home, runtime } = fixture(context)
  const service = runtime()
  const { serverId } = await service.connect()
  const owner = await readDaemonInstance(home)
  if (!owner?.listen || owner.serverId !== serverId) throw new Error('Missing fixture daemon')
  retireTestStage(context, dirname(owner.listen), owner.pid)
  process.kill(owner.pid, 'SIGKILL')
  await vi.waitFor(() => expect(stopped(owner.pid)).toBe(true))
  renameSync(owner.listen, owner.listen + '.old')
  writeFileSync(owner.listen, 'preserve', { flag: 'wx', mode: 0o600 })
  await service.close()
  expect(readFileSync(owner.listen, 'utf8')).toBe('preserve')
  expect(existsSync(join(options.dataRoot, 'paseo.lock'))).toBe(true)
  // The next launch clears it, once the lock proves that nobody is left.
  rmSync(join(home, 'paseo.pid'))
}, 30_000)

/** The host outlives each runtime, as the guard outlives each backend. */
function lasting(context: TestContext, dataRoot: string) {
  const host = localHost(dataRoot)
  context.onTestFinished(() => host.stop())
  return { ...host, release: async () => {} }
}

test('the next backend checks its settings but keeps the daemon while a turn is in progress', async (context) => {
  const { options, home, runtime, root } = fixture(context)
  writeFileSync(join(root, 'hold'), '1')
  const host = lasting(context, options.dataRoot)
  const start = vi.spyOn(host, 'start')
  const first = runtime({ host })
  const { client, workspace, serverId } = await first.connect()
  const { id: workspaceId } = await workspace()
  const agent = await client.createAgent({
    provider: 'sample', model: 'test', cwd: options.workspacePath, workspaceId, agentId: randomUUID(),
    initialPrompt: 'fixture', idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
  })
  await vi.waitFor(() => expect(existsSync(join(root, 'received'))).toBe(true), { timeout: 10_000 })
  const daemon = await host.get()
  await first.close()
  const settings = lstatSync(join(home, 'config.json')).mtimeMs
  const sample = { ...options.providers.sample!, label: 'Changed' }
  const launch = vi.fn(async () => ({ environment: options.environment, agents: { providers: { sample } } }))
  const second = runtime({ host, launch })
  const next = await second.connect()
  expect(await host.get()).toEqual(daemon)
  expect([next.serverId, (await next.workspace()).id]).toEqual([serverId, workspaceId])
  expect((await next.client.fetchAgent(agent.id))?.agent.status).toBe('running')
  expect(launch).toHaveBeenCalledOnce()
  expect(start).toHaveBeenCalledOnce()
  expect(lstatSync(join(home, 'config.json')).mtimeMs).toBe(settings)
}, 45_000)

test.for(['version', 'process', 'record'] as const)('a running daemon whose %s does not match is replaced, never adopted', { timeout: 45_000 }, async (kind, context) => {
  const { options, home, runtime } = fixture(context)
  const host = lasting(context, options.dataRoot)
  const first = runtime({ host })
  const { serverId } = await first.connect()
  await first.close()
  const daemon = await host.get()
  const file = join(options.dataRoot, 'paseo.lock')
  if (kind === 'record') renameSync(join(home, 'paseo.pid'), join(home, 'paseo.pid.moved'))
  else {
    const lease = JSON.parse(readFileSync(file, 'utf8'))
    if (kind === 'version') lease.service.version = '0.22.3'
    else lease.service.started = 'Thu Jan 1 00:00:00 1970'
    writeFileSync(file, JSON.stringify(lease))
  }
  const second = runtime({ host })
  await second.start()
  await vi.waitFor(async () => {
    const active = await host.get()
    expect(active).toBeTruthy()
    expect(active?.pid).not.toBe(daemon?.pid)
  }, { timeout: 20_000 })
  const next = await second.connect()
  expect(next.serverId).toBe(serverId)
  expect(stopped(daemon!.pid)).toBe(true)
  expect(JSON.parse(readFileSync(file, 'utf8')).service.version).toBe('0.22.4')
})

test('a backend that gives up waiting never stops the running daemon, and the next one still gets one', async (context) => {
  const { options, runtime } = fixture(context)
  const host = lasting(context, options.dataRoot)
  const impatient = runtime({ host, timeoutMs: 300 })
  await expect(impatient.start()).rejects.toMatchObject({ code: 'oa:runtime.timeout' })
  expect(await host.get()).toBeNull()
  const first = runtime({ host })
  await first.start()
  const daemon = (await host.get())!
  process.kill(daemon.pid, 'SIGSTOP')
  try { await expect(impatient.connect()).rejects.toMatchObject({ code: 'oa:runtime.timeout' }) } finally {
    process.kill(daemon.pid, 'SIGCONT')
  }
  expect(await host.get()).toEqual(daemon)
}, 45_000)

test('a waiting launch takes the same persistent lock after the previous worker has stopped', async (context) => {
  const { options, home, runtime } = fixture(context)
  const lock = join(options.dataRoot, 'paseo.lock')
  const old = runtime()
  const first = await old.connect()
  const owner = (await readDaemonInstance(home))!
  const inode = lstatSync(lock).ino
  const next = runtime()
  const waiting = next.connect()
  await new Promise(resolve => setTimeout(resolve, 150))
  expect(next.status).toBe('connecting')
  expect((await readDaemonInstance(home))?.pid).toBe(owner.pid)
  await old.close()
  const current = await waiting
  expect(current.serverId).toBe(first.serverId)
  const successor = (await readDaemonInstance(home))!
  expect(successor.pid).not.toBe(owner.pid)
  expect(stopped(owner.pid)).toBe(true)
  expect(lstatSync(lock).ino).toBe(inode)
  expect(JSON.parse(readFileSync(lock, 'utf8')).pid).toBe(successor.pid)
  await next.close()
  expect(lstatSync(lock).ino).toBe(inode)
}, 45_000)

test.for(['published', 'unpublished'] as const)('a new backend can reclaim both killed owners with %s listeners without adopting a stale PID', { timeout: 45_000 }, async (state, context) => {
  const { root, options, home, runtime } = fixture(context)
  const host = fork(join(import.meta.dirname, 'application.ts'), {
    cwd: root, env: { HOME: root, OA_DATA_ROOT: options.dataRoot, TMPDIR: root, PATH: options.environment.PATH },
    execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const exit = new Promise<void>((resolve) => { host.once('close', () => resolve()) })
  context.onTestFinished(async () => { if (host.connected) host.disconnect(); await exit })
  const ready = new Promise<{ serverId: string }>((resolve, reject) => {
    host.once('message', resolve)
    host.once('error', reject)
    host.once('exit', () => reject(new Error('backend stopped before startup')))
  })
  host.send(options)
  const first = await ready
  const owner = await readDaemonInstance(home)
  if (!owner?.listen || owner.serverId !== first.serverId) throw new Error('Missing fixture daemon')
  const stage = dirname(owner.listen)
  retireTestStage(context, stage, owner.pid)
  const path = join(options.dataRoot, 'paseo.lock')
  const inode = lstatSync(path).ino
  process.kill(owner.pid, 'SIGKILL')
  host.kill('SIGKILL')
  await exit
  await vi.waitFor(() => expect(stopped(owner.pid)).toBe(true))
  if (state === 'unpublished') {
    // Reproduce the disk state between bind and the worker's second publication.
    expect(lstatSync(owner.listen).isSocket()).toBe(true)
    const lease = JSON.parse(readFileSync(path, 'utf8'))
    delete lease.listeners
    writeFileSync(path, JSON.stringify(lease))
  }
  const record = join(home, 'paseo.pid')
  expect(existsSync(record)).toBe(true)
  const replacement = runtime()
  const current = await replacement.connect()
  expect(current.serverId).toBe(first.serverId)
  expect((await readDaemonInstance(home))?.pid).not.toBe(owner.pid)
  expect(existsSync(stage)).toBe(false)
  expect(lstatSync(path).ino).toBe(inode)
  await replacement.close()
})

test('backend death frees its own lock even while the old worker still holds the daemon lock', async (context) => {
  const { first, owner, host, options, killParent, runtime } = await application(context)
  const path = join(options.dataRoot, 'backend.lock')
  const backend = JSON.parse(readFileSync(path, 'utf8'))
  expect(backend.pid).toBe(host.pid)
  await expect(lockBackend(options.dataRoot)).rejects.toThrow('已由进程 ' + host.pid)
  const worker = owner.pid
  process.kill(worker, 'SIGSTOP')
  const draining = killParent()
  try {
    await vi.waitFor(() => expect(stopped(backend.pid)).toBe(true))
    const release = await lockBackend(options.dataRoot)
    context.onTestFinished(release)
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(process.pid)
    const next = runtime({ timeoutMs: 200 })
    await expect(next.connect()).rejects.toMatchObject({ code: 'oa:runtime.timeout' })
    expect((await readDaemonInstance(join(options.dataRoot, 'paseo')))?.pid).toBe(worker)
    await expect(lockBackend(options.dataRoot)).rejects.toThrow('已由进程 ' + process.pid)
  } finally {
    process.kill(worker, 'SIGCONT')
    await draining
  }
  const reopened = await runtime().connect()
  expect(reopened.serverId).toBe(first.serverId)
  expect((await reopened.workspace()).id).toBe(first.workspaceId)
}, 45_000)

async function competingBackend(context: TestContext) {
  const { options } = fixture(context)
  const root = options.dataRoot
  const child = fork(join(import.meta.dirname, 'lock-owner.ts'), {
    env: { HOME: options.environment.HOME, OA_DATA_ROOT: root, PATH: options.environment.PATH },
    execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const exited = new Promise<void>((resolve) => { child.once('exit', () => resolve()) })
  function close() {
    if (child.connected) child.disconnect()
    return exited
  }
  context.onTestFinished(close)
  await new Promise<void>((resolve, reject) => {
    child.once('message', () => resolve())
    child.once('error', reject)
    child.once('exit', () => reject(Error('Lock holder exited before startup')))
  })
  const path = join(root, 'backend.lock')
  const original = readFileSync(path, 'utf8')
  const { pid, startedAt } = JSON.parse(original)
  expect(pid).toBe(child.pid)
  const message = `${root} 已由进程 ${pid} 占用，启动时间 ${startedAt}`
  return { root, close, path, original, message }
}

test.concurrent('guarded starts can take the lock three seconds later but direct starts never wait for release', async (context) => {
  const { root, close, message } = await competingBackend(context)
  const start = performance.now()
  await expect(lockBackend(root)).rejects.toMatchObject({ code: 'oa:runtime.occupied', message })
  expect(performance.now() - start).toBeLessThan(1000)
  const timer = setTimeout(close, 3000)
  try {
    const release = await lockBackend(root, true)
    try {
      expect(performance.now() - start).toBeGreaterThanOrEqual(2990)
      expect(performance.now() - start).toBeLessThan(5000)
    } finally { release() }
  } finally { clearTimeout(timer) }
}, 16_000)

test.concurrent('a guarded start times out after ten seconds with the same owner diagnostic and no writes', async (context) => {
  const { root, path, original, message } = await competingBackend(context)
  const previous = lstatSync(path)
  const start = performance.now()
  await expect(lockBackend(root, true)).rejects.toMatchObject({ code: 'oa:runtime.occupied', message })
  const elapsed = performance.now() - start
  expect(elapsed).toBeGreaterThanOrEqual(9990)
  expect(elapsed).toBeLessThan(11_000)
  expect(readFileSync(path, 'utf8')).toBe(original)
  expect(lstatSync(path).mtimeMs).toBe(previous.mtimeMs)
}, 16_000)

test('two changed login environments keep the service, a build or provider change replaces it exactly once', async (context) => {
  const { options, home, runtime } = fixture(context)
  const host = lasting(context, options.dataRoot)
  const start = vi.spyOn(host, 'start')
  const lock = join(options.dataRoot, 'paseo.lock')
  const record = () => JSON.parse(readFileSync(lock, 'utf8'))
  const first = runtime({ host, build: 'one' })
  await first.start()
  const original = await host.get()
  await first.close()
  expect(record().launchDigest).toMatch(/^[a-f0-9]{64}$/)
  expect(lstatSync(join(record().stage.directory, 'launch.key')).mode & 0o777).toBe(0o600)
  const sample = options.providers.sample!
  const secret = randomUUID()
  async function adopt(build: string, profile: typeof sample, count: number) {
    const environment = { ...options.environment, PATH: options.environment.PATH + ':/unused', STARSHIP_SESSION_KEY: randomUUID() }
    const checked = Promise.withResolvers<void>()
    const service = runtime({ host, build, environment, providers: { sample: profile },
      deferred(reason) { if (!reason) checked.resolve() },
    })
    const previous = start.mock.calls.length
    await service.connect()
    await checked.promise
    if (count > previous) {
      await vi.waitFor(async () => {
        expect(start).toHaveBeenCalledTimes(count)
        expect(await host.get()).toBeTruthy()
      }, { timeout: 20_000 })
    }
    await service.close()
    expect(start).toHaveBeenCalledTimes(count)
    expect(readFileSync(lock, 'utf8')).not.toContain(secret)
    expect(readFileSync(lock, 'utf8')).not.toContain(environment.STARSHIP_SESSION_KEY)
  }
  const reordered = Object.fromEntries(Object.entries(sample).reverse())
  await adopt('one', reordered, 1)
  await adopt('one', sample, 1)
  expect(await host.get()).toEqual(original)
  await adopt('two', sample, 2)
  await adopt('two', sample, 2)
  const updated = { ...sample, label: 'Updated', env: { API_KEY: secret } }
  await adopt('two', updated, 3)
  await adopt('two', { ...updated, env: { API_KEY: randomUUID() } }, 4)
  expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).agents.providers.sample.label).toBe('Updated')
  const old = record()
  delete old.launchDigest
  writeFileSync(lock, JSON.stringify(old))
  const profile = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).agents.providers.sample
  await adopt('two', profile, 5)
}, 90_000)

test('a slow, then invalid source never blocks an old client and the repaired plan is used after stop', async (context) => {
  const { options, runtime } = fixture(context)
  const host = lasting(context, options.dataRoot)
  const service = runtime({ host, build: 'one' })
  await service.start()
  await service.close()
  const original = await host.get()
  const input = Promise.withResolvers<void>()
  const warned = Promise.withResolvers<string>()
  let broken = true
  let stopped = false
  const stop = host.stop
  host.stop = async () => { stopped = true; await stop() }
  const next = runtime({ host, build: 'two', deferred(reason) { if (reason) warned.resolve(reason) },
    async launch() {
      if (stopped) throw new Error('source removed during shutdown')
      await input.promise
      return { environment: options.environment, agents: { providers: broken ? { constructor: {} } : options.providers } }
    },
  })
  const current = await next.connect()
  expect((await current.client.fetchAgents()).entries).toEqual([])
  input.resolve()
  expect(await warned.promise).toContain('提供方')
  expect(await host.get()).toEqual(original)
  expect(await current.workspace()).toBeTruthy()
  broken = false
  await vi.waitFor(async () => {
    expect(await host.get()).toBeTruthy()
    expect(await host.get()).not.toEqual(original)
  }, { timeout: 20_000 })
  expect(await (await next.connect()).workspace()).toBeTruthy()
}, 45_000)

test('an older service without current client features is checked for work before replacement', async (context) => {
  const { options, runtime } = fixture(context)
  const host = lasting(context, options.dataRoot)
  const first = runtime({ host, build: 'first' })
  await first.start()
  const original = await host.get()
  await first.close()
  const file = join(options.dataRoot, 'paseo.lock')
  const lease = JSON.parse(readFileSync(file, 'utf8'))
  lease.service.version = '0.22.3'
  delete lease.launchDigest
  writeFileSync(file, JSON.stringify(lease))
  const status = DaemonClient.prototype.getLastServerInfoMessage
  const read = vi.spyOn(DaemonClient.prototype, 'getLastServerInfoMessage').mockImplementation(function (this: DaemonClient) {
    const hello = status.call(this)
    return hello && { ...hello, version: '0.22.3', features: { ...hello.features, ownedSubscriptions: false } }
  })
  const second = runtime({ host, build: 'second' })
  try {
    await second.start()
    await vi.waitFor(async () => {
      const current = await host.get()
      expect(current).toBeTruthy()
      expect(current?.pid).not.toEqual(original?.pid)
    }, { timeout: 20_000 })
  } finally { read.mockRestore() }
  expect(await (await second.connect()).workspace()).toBeTruthy()
}, 40_000)
