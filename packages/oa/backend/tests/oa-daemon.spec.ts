import { join } from 'node:path'
import { createHostClient } from '@getpaseo/client/node'
import { createBackendError, type KernelStatus, type MutableDaemonConfig, type OaCommandRoute } from '@openatelier/backend-contract'
import { expect, test, vi, type TestContext } from 'vitest'
import { messages } from '../src/oa/locales.ts'
import { fixture } from './oa-fixture.ts'

const config: MutableDaemonConfig = {
  providers: {}, metadataGeneration: { providers: [] }, mcp: { injectIntoAgents: false },
  browserTools: { enabled: false }, autoArchiveAfterMerge: false, enableTerminalAgentHooks: false, appendSystemPrompt: '',
}

function data(response: OaCommandRoute): unknown {
  expect(response).toMatchObject({ kind: 'done', stderr: '', exitCode: 0 })
  if (response.kind !== 'done') throw new Error('No reply')
  return JSON.parse(response.stdout)
}

function setup(context: TestContext) {
  const f = fixture(context)
  const client = createHostClient(join(f.root, 'unused'), { clientType: 'cli', clientId: 'fixture' })
  const connected = vi.spyOn(client, 'isConnected', 'get').mockReturnValue(true)
  const getStatus = vi.spyOn(client, 'getDaemonStatus').mockResolvedValue({
    requestId: 'request', version: 'sample', serverId: 'other', pid: f.record.pid + 1, nodePath: 'runtime',
    providers: [{ provider: 'sample', available: true }], terminalsUnavailable: 'disabled',
    terminalCleanupUnconfirmed: [{ pid: 99, role: 'worker', reason: 'test', detail: 'pending' }],
    listen: 'private', extraListeners: [], relay: null, tailscale: { ip: null, address: null, state: 'off' },
  })
  const reload = vi.spyOn(client, 'reloadDaemonConfig').mockResolvedValue({
    requestId: 'request', appliedPaths: ['a'], restartRequiredPaths: ['b'], overrideControlledPaths: ['c'],
  })
  const get = vi.fn<typeof f.parts.config.get>().mockResolvedValue(config)
  const patch = vi.fn<typeof f.parts.config.patch>().mockResolvedValue(config)
  f.connect.mockResolvedValue({ client, ended: new AbortController().signal })
  return { ...f, connected, getStatus, reload, get, patch }
}

test('status probes the worker and keeps the supervisor fields, without addresses or service directories', async (context) => {
  const f = setup(context)
  await f.start()
  const reply = data(await f.command('daemon', 'status', '--json'))
  expect(f.getStatus).toHaveBeenCalledTimes(1)
  expect(reply).toEqual({
    localDaemon: 'running', connectedDaemon: 'reachable', pid: f.record.pid, startedAt: f.record.startedAt,
    serverId: f.record.serverId, hostname: f.record.hostname, desktopManaged: true, daemonVersion: 'sample',
    workerPid: f.record.pid + 1, daemonNode: 'runtime', providers: [{ provider: 'sample', available: true }],
    terminals: 'disabled', terminalCleanupUnconfirmed: [{ pid: 99, role: 'worker', reason: 'test', detail: 'pending' }],
  })
  for (const key of ['state', 'home', 'listen', 'ownerEndpoint', 'configuredListen', 'logPath', 'relay', 'tailscale', 'extraListeners']) {
    expect(reply).not.toHaveProperty(key)
  }
  f.connected.mockReturnValue(false)
  const plain = await f.command('status')
  expect(plain.kind === 'done' && plain.stdout).toContain('connectedDaemon: unreachable\n')
  expect(f.getStatus).toHaveBeenCalledTimes(2)
})

const inactive: [KernelStatus, string, string][] = [
  [{ state: 'reconnecting', version: 'test' }, 'running', 'unreachable'],
  [{ state: 'starting' }, 'not_ready', 'not_probed'],
  [{ state: 'offline', reason: 'failed', logTail: ['boot error', 'token=synthetic'] }, 'stopped', 'not_probed'],
]
for (const [status, localDaemon, connectedDaemon] of inactive) {
  test('status is a successful observation when ' + status.state, async (context) => {
    const f = setup(context)
    await f.start({ ...f.parts, kernel: { ...f.kernel, process: undefined, status } })
    const result = data(await f.command('--json', 'status'))
    expect(result).toMatchObject({ localDaemon, connectedDaemon, pid: null, startedAt: null, hostname: null, desktopManaged: false })
    if (status.state === 'offline') {
      expect(result).toHaveProperty('note', messages.offline + '\nfailed\nboot error')
    }
    expect(f.connect).not.toHaveBeenCalled()
  })
}

test('reload exposes only the three path lists and the application restart command', async (context) => {
  const f = setup(context)
  await f.start()
  for (const args of [['reload'], ['daemon', 'reload']]) {
    expect(data(await f.command(...args, '--json'))).toEqual({
      restartCommand: 'oa daemon restart', appliedPaths: ['a'], restartRequiredPaths: ['b'], overrideControlledPaths: ['c'],
    })
  }
  expect(f.reload).toHaveBeenCalledTimes(2)
})

test('restart waits for the kernel before reporting the new status', async (context) => {
  const f = setup(context)
  const ready = Promise.withResolvers<undefined>()
  const started = Promise.withResolvers<undefined>()
  f.restart.mockImplementation(() => {
    started.resolve(undefined)
    return ready.promise
  })
  await f.start()
  const pending = f.command('restart', '--json')
  await started.promise
  expect(f.getStatus).not.toHaveBeenCalled()
  ready.resolve(undefined)
  expect(data(await pending)).toMatchObject({ connectedDaemon: 'reachable' })
})

test('get uses masked configuration and set builds nested changes with typed or literal values', async (context) => {
  const f = setup(context)
  await f.start({ ...f.parts, config: { get: f.get, patch: f.patch } })
  const call = (...args: string[]) => f.command('daemon', 'config', ...args, '--json')
  expect(data(await call('get'))).toMatchObject({ value: config })
  expect(data(await call('get', 'mcp.injectIntoAgents'))).toMatchObject({ value: false, set: true })
  expect(data(await call('get', 'mcp.absent'))).toMatchObject({ set: false })
  expect(data(await call('set', 'mcp.injectIntoAgents', 'true'))).toMatchObject({ set: true })
  expect(f.patch).toHaveBeenCalledWith({ mcp: { injectIntoAgents: true } })
  await call('set', 'appendSystemPrompt', 'true', '--string')
  expect(f.patch).toHaveBeenCalledWith({ appendSystemPrompt: 'true' })
  for (const field of ['providers', 'listen', 'plugins']) {
    const message = 'These settings cannot be changed here: ' + field
    f.patch.mockRejectedValueOnce(createBackendError({ code: 'oa/field-locked', message }))
    const refused = await call('set', field, 'test')
    expect(refused).toMatchObject({ exitCode: 1, stderr: JSON.stringify({ error: { code: 'oa/field-locked', message } }) + '\n' })
  }
  expect(await call('unset', 'providers')).toMatchObject({ exitCode: 1 })
  expect(await call('set', '__proto__.bad', '1')).toMatchObject({ exitCode: 1 })
  expect(f.patch).toHaveBeenCalledTimes(5)
  expect(f.openChannel).not.toHaveBeenCalled()
})

test('config errors identify the field and log only a code, never the submitted value', async (context) => {
  const f = setup(context)
  const value = 'synthetic-test-value'
  f.patch.mockRejectedValueOnce(Object.assign(new Error(value), { code: 'INVALID_FIELD' }))
  await f.start({ ...f.parts, config: { get: f.get, patch: f.patch } })
  const response = await f.command('daemon', 'config', 'set', 'mcp.injectIntoAgents', value, '--json')
  expect(response.kind).toBe('done')
  if (response.kind !== 'done') return
  expect(response.exitCode).toBe(1)
  expect(JSON.parse(response.stderr)).toEqual({ error: { code: 'OA_CONFIG', message: messages.field + ' mcp.injectIntoAgents' } })
  expect(f.log.mock.calls).toEqual([['INVALID_FIELD']])
})

test('only config reads and forwarding expire while a slow restart finishes', { timeout: 24_000 }, async (context) => {
  const f = setup(context)
  f.get.mockImplementation(() => new Promise(() => {}))
  f.connect.mockImplementationOnce(() => new Promise(() => {}))
  f.restart.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 17_000)) })
  await f.start({ ...f.parts, config: { get: f.get, patch: f.patch } })
  const [ls, get, restart] = await Promise.all([
    f.command('ls', '--json'), f.command('daemon', 'config', 'get', '--json'), f.command('restart', '--json'),
  ])
  for (const response of [ls, get]) {
    expect(response).toMatchObject({ kind: 'done', exitCode: 1 })
    expect(response.kind === 'done' && JSON.parse(response.stderr)).toMatchObject({ error: { code: 'OA_TIMEOUT' } })
  }
  expect(data(restart)).toMatchObject({ connectedDaemon: 'reachable' })
})
