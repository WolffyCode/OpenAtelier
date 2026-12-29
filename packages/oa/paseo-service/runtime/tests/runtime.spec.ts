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
  expect(reopened.workspaceId).toBe(first.workspaceId)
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
  expect(second.workspaceId).toBe(first.workspaceId)
  expect((await readDaemonInstance(home))?.pid).not.toBe(owner.pid)
}, 45_000)

test('the parent preserves a substituted PID file even after its child dies', async (context) => {
  const { options, home } = fixture(context)
  const service = createPaseoRuntime(options)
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
  await expect(service.close()).rejects.toMatchObject({ code: 'oa:runtime.shutdown' })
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
      mkdirSync(dirname(endpoint), { mode: 0o700 })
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
    else expect(host.exitCode).toBe(2)
    expect(existsSync(lease)).toBe(true)
  },
)

test('after daemon death the parent leaves a new same-name file untouched', async (context) => {
  const { options, home } = fixture(context)
  const runtime = createPaseoRuntime(options)
  const { serverId } = await runtime.connect()
  const owner = await readDaemonInstance(home)
  if (!owner?.listen || owner.serverId !== serverId) throw new Error('Missing fixture daemon')
  retireTestStage(context, dirname(owner.listen), owner.pid)
  process.kill(owner.pid, 'SIGKILL')
  await vi.waitFor(() => expect(stopped(owner.pid)).toBe(true))
  renameSync(owner.listen, owner.listen + '.old')
  writeFileSync(owner.listen, 'preserve', { flag: 'wx', mode: 0o600 })
  await expect(runtime.close()).rejects.toMatchObject({ code: 'oa:runtime.shutdown' })
  expect(readFileSync(owner.listen, 'utf8')).toBe('preserve')
  expect(existsSync(join(options.dataRoot, 'paseo.lock'))).toBe(true)
}, 30_000)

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
  expect(reopened.workspaceId).toBe(first.workspaceId)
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
