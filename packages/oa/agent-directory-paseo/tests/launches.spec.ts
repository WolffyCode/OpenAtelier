/** What a Session brings reaches the daemon's memory before anything that may start its agent, and nothing of it is saved. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpServerId, PluginId } from '@openatelier/agent-contracts/extensions'
import type { CarriedPlugin, Resources } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CreateInput, MessageId, OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent, PaseoSupplier } from '../src/agent.ts'
import type { QueuedItem } from '../src/client.ts'
import { PaseoLaunches } from '../src/launches.ts'
import { endedSegments, supplierIdOf } from '../src/standing.ts'
import { Guard } from '../src/leases.ts'
import { agentProvider } from '../src/provider.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
const operationId = brandString<OperationId>('op')
const kit = brandString<PluginId>('kit')
const docs = brandString<McpServerId>('docs')
const carried = { pluginIds: [kit], mcpServerIds: [docs] }

const entry = (enabled: boolean, directory?: string): CarriedPlugin => ({
  id: kit, enabled, name: 'kit', ...directory === undefined ? {} : { directory },
  contents: { skills: [{ name: 'hello', description: '' }], commands: [], agents: [], hooks: [], mcpServers: [], other: [] },
})
const loading: PaseoAgent = {
  ...scripted, pluginParts: [{ part: 'skills', support: 'native' }], mcpTransports: { http: true },
  takesDirectories: true,
  launchArguments: ({ plugins, directories, personaId, fallbackModelIds, modelId }) => [
    ...modelId === undefined ? [] : [`--on=${modelId}`], ...plugins.map(path => `--plugin=${path}`), ...directories.map(path => `--dir=${path}`),
    ...personaId === undefined ? [] : [`--as=${personaId}`], ...fallbackModelIds.map(id => `--or=${id}`),
  ],
  pluginCommandName: (plugin, name) => `${plugin}:${name}`,
}

function setup(agent: PaseoAgent, plugin = entry(true, '/plugins/kit')) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const resources: Resources = {
    plugins: [plugin], instructions: 'Be brief.',
    mcpServers: [{ id: docs, name: 'docs', enabled: true, server: { type: 'http', name: 'docs', url: 'https://h.invalid', headers: [{ name: 'Key', value: 'secret-1' }] } }],
  }
  const source = { ...noResources, resolve: () => Promise.resolve(resources) }
  const options = { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: source }
  const provider = agentProvider(agent, runtime, options, vi.fn())
  const create = (chosen: Partial<CreateInput> = {}) => provider.create({
    proposedId: brandString<OaSessionId>('oa-1'), resources: { carried },
    input: { operationId, hostId, agentId: scripted.id, cwd: '/work', directories: ['/more'], ...chosen },
  }, signal)
  // Which request and connection hand it over is checked on its own.
  const prepared = () => paseo.calls.invokePluginRpc.mock.calls.filter(([, method]) => method === 'prepare').map(([, , input]) => {
    const { requestId: _request, holdId: _hold, forMs: _for, ...given } = input as Record<string, unknown>
    return given
  })
  return { ...paseo, provider, create, prepared }
}

test('a Session\'s plugins, servers, instructions and directories are handed over before each start, and saved by id only', async () => {
  const { calls, provider, create, prepared, state } = setup(loading)
  const { native } = await create()
  const brought = {
    sessionId: 'oa-1', provider: 'scripted', supplierId: 'official', arguments: ['--on=opus', '--plugin=/plugins/kit', '--dir=/more'], instructions: 'Be brief.',
    mcpServers: { docs: { type: 'http', url: 'https://h.invalid', headers: { Key: 'secret-1' } } },
  }
  assert.deepEqual(prepared(), [brought])
  // Forgotten once the request is over, so the daemon cannot start the agent by itself on it.
  const handed = () => calls.invokePluginRpc.mock.calls.filter(([, method]) => method !== 'connect').map(([, method, input]) => {
    const { sessionId, requestId, holdId } = input as { sessionId: string; requestId: string; holdId?: string }
    return [method, sessionId, requestId, holdId]
  })
  const [[, , requestId, holdId]] = handed() as [[string, string, string, string]]
  assert.deepEqual(handed(), [['prepare', 'oa-1', requestId, holdId], ['release', 'oa-1', requestId, undefined]])
  assert.deepEqual(calls.observePluginRpc.mock.calls.map(([, method, input]) => [method, input]), [['hold', { holdId }]])
  const { calls: asked, invocationCallOrder } = calls.invokePluginRpc.mock
  const orderOf = (method: string) => invocationCallOrder[asked.findIndex(([, name]) => name === method)]!
  assert.ok(orderOf('connect') < orderOf('prepare'))
  assert.ok(orderOf('prepare') < calls.createAgent.mock.invocationCallOrder[0]!)
  assert.ok(calls.createAgent.mock.invocationCallOrder[0]! < orderOf('release'))
  assert.ok(!JSON.stringify(calls.createAgent.mock.calls).includes('secret-1'))
  state.agents[0]!.status = 'closed'
  await provider.channel!.send(native, { operationId, prompt: [{ type: 'text', text: 'hi' }] }, brandString<MessageId>('m1'), signal)
  assert.deepEqual(prepared(), [brought, brought])
  const preparations = calls.invokePluginRpc.mock.calls.flatMap(([, method], index) => method === 'prepare' ? [calls.invokePluginRpc.mock.invocationCallOrder[index]!] : [])
  assert.ok(preparations[1]! < calls.sendAgentMessage.mock.invocationCallOrder[0]!)
  await provider.channel!.configure!(native, { configId: 'plan_mode', value: true }, signal)
  assert.equal(prepared().length, 3)
  const frame = await next(provider.channel!.follow(native, undefined, signal)[Symbol.asyncIterator]())
  assert.ok(frame.kind === 'baseline')
  const { plugins, mcpServers, directories } = frame.page.state
  assert.deepEqual({ plugins, mcpServers, directories }, {
    plugins: [{ id: kit, name: 'kit', parts: [{ part: 'skills', support: 'native' }] }], mcpServers: [{ id: docs, name: 'docs' }], directories: ['/more'],
  })
})

test('a plugin that is turned off or cannot be used is not loaded and says why, and a draft lists the commands of one that can be used', async () => {
  const query = { hostId, agentId: scripted.id, cwd: '/work', pluginIds: [kit] }
  for (const [enabled, problem] of [[true, 'unusable'], [false, 'disabled']] as const) {
    const off = setup(loading, entry(enabled))
    const { native } = await off.create()
    assert.deepEqual((off.prepared()[0] as { arguments: unknown }).arguments, ['--on=opus', '--dir=/more'])
    const frame = await next(off.provider.channel!.follow(native, undefined, signal)[Symbol.asyncIterator]())
    assert.ok(frame.kind === 'baseline')
    assert.deepEqual(frame.page.state.plugins, [{ id: kit, name: 'kit', parts: [{ part: 'skills', support: 'unsupported' }], problem }])
    assert.deepEqual((await off.provider.commands!(query, signal)).filter(command => command.runner === 'agent'), [])
  }
  const { provider, state } = setup(loading)
  const hello = { name: 'kit:hello', aliases: [], description: '', kind: 'skill', pluginId: kit, runner: 'agent' }
  assert.deepEqual((await provider.commands!(query, signal)).filter(command => command.runner === 'agent'), [hello])
  // Once the agent reports it itself, it is still told whose it is.
  state.commands = [{ name: 'kit:hello', description: 'Says hello', argumentHint: '', kind: 'command' }]
  assert.deepEqual((await provider.commands!(query, signal)).filter(command => command.runner === 'agent'), [{ ...hello, description: 'Says hello' }])
})

test('an agent that cannot load plugins gets their servers on their own, and refuses further directories', async (context) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-launch-')))
  context.onTestFinished(() => { rmSync(root, { recursive: true }) })
  mkdirSync(join(root, '.claude-plugin'))
  writeFileSync(join(root, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'kit', mcpServers: { files: { command: '${CLAUDE_PLUGIN_ROOT}/serve' }, docs: { command: 'other' } } }))
  const agent: PaseoAgent = { ...scripted, pluginParts: [{ part: 'mcp-servers', support: 'converted' }] }
  const { create, provider, prepared } = setup(agent, { ...entry(true, root), name: 'my.kit' })
  await assert.rejects(create(), { code: 'unsupported' })
  await provider.create({
    proposedId: brandString<OaSessionId>('oa-2'), resources: { carried }, input: { operationId, hostId, agentId: scripted.id, cwd: '/work' },
  }, signal)
  assert.deepEqual(prepared().map(input => (input as { mcpServers: object }).mcpServers), [{
    'plugin_my-kit_files': { type: 'stdio', command: `${root}/serve`, args: [], env: {} },
    // The one of the plugin does not take the place of the user's.
    'plugin_my-kit_docs': { type: 'stdio', command: 'other', args: [], env: {} }, docs: { type: 'http', url: 'https://h.invalid', headers: { Key: 'secret-1' } },
  }])
})

test('a Session starts as the chosen agent, and its fallback models go along only on the connection they are from', async () => {
  const { create, state } = setup(loading)
  await create({ personaId: 'reviewer', fallbackModelIds: ['b', 'c'] })
  const metadata = state.agents[0]!.metadata!
  const started = async (moved: Record<string, string>) => {
    const { runtime } = fakeRuntime(fakePaseo().client)
    const lease = await runtime.acquire(signal)
    const launches = new PaseoLaunches(loading, noResources, runtime, () => {})
    const handed = vi.spyOn(lease.client, 'invokePluginRpc')
    const agent = { provider: loading.provider, metadata: { ...metadata, ...moved } }
    await launches.prepare(new Guard(lease, signal), agent)
    const { personaId, fallbackModelIds } = await launches.shown(agent)
    const { requestId: _request, holdId: _hold, forMs: _for, ...given } = handed.mock.lastCall?.[2] as Record<string, unknown>
    return [given, personaId, fallbackModelIds]
  }
  const brought = (supplierId: string, ...more: string[]) => ({
    sessionId: 'oa-1', provider: 'scripted', supplierId, instructions: '', mcpServers: {}, arguments: ['--dir=/more', '--as=reviewer', ...more],
  })
  assert.deepEqual(await started({}), [brought('official', '--or=b', '--or=c'), 'reviewer', ['b', 'c']])
  assert.deepEqual(await started({ 'oa.supplierId': 'relay' }), [brought('relay'), 'reviewer', undefined])
})

test('one hold is opened for a connection, and each request hands over under a name of its own', async () => {
  const { create, calls } = setup(loading)
  await create()
  await create()
  const requests = calls.invokePluginRpc.mock.calls
    .filter(([, method]) => method === 'prepare')
    .map(([, , input]) => input as { requestId: string; holdId: string })
  const holdIds = new Set(requests.map(({ holdId }) => holdId))
  const requestIds = new Set(requests.map(({ requestId }) => requestId))
  assert.equal(calls.observePluginRpc.mock.calls.length, 1)
  assert.deepEqual([requests.length, holdIds.size, requestIds.size], [2, 1, 2])
})

test('a request that hands a Session over twice renews it with one timer, which stops when the request ends', async () => {
  const { create, state } = setup(loading)
  await create()
  const metadata = state.agents[0]!.metadata!
  const { runtime } = fakeRuntime(fakePaseo().client)
  const lease = await runtime.acquire(signal)
  const launches = new PaseoLaunches(loading, noResources, runtime, () => {})
  const handed = vi.spyOn(lease.client, 'invokePluginRpc')
  const renewals = () => handed.mock.calls.filter(([, method]) => method === 'renew').length
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  onTestFinished(() => { vi.useRealTimers() })
  const guard = new Guard(lease, signal)
  // As when a restart failed and the Session is put back as it was.
  await launches.prepare(guard, { provider: 'scripted', metadata })
  await launches.prepare(guard, { provider: 'scripted', metadata })
  await vi.advanceTimersByTimeAsync(10_000)
  assert.equal(renewals(), 1)
  await guard.end(() => {})
  await vi.advanceTimersByTimeAsync(60_000)
  assert.deepEqual([renewals(), handed.mock.calls.filter(([, method]) => method === 'release').length], [1, 1])
})

test('a hold the daemon ended by itself is opened anew with the next request', async () => {
  const { create, calls } = setup(loading)
  await create()
  const [opened] = calls.observePluginRpc.mock.results.map(({ value }) => value as ReturnType<typeof calls.observePluginRpc>)
  const [observer] = vi.mocked(opened!.subscribe).mock.calls[0] ?? []
  observer?.update({ type: 'plugin.rpc.closed', payload: { subscriptionId: 's1', error: 'Plugin reloaded' } } as never)
  await create()
  const holdIds = calls.observePluginRpc.mock.calls.map(([, , input]) => (input as { holdId: string }).holdId)
  const lastHanded = calls.invokePluginRpc.mock.calls.filter(([, method]) => method === 'prepare').at(-1)?.[2] as { holdId: string }
  assert.deepEqual([holdIds.length, new Set(holdIds).size, lastHanded.holdId === holdIds[1]], [2, 2, true])
  assert.equal(vi.mocked(opened!.release).mock.calls.length, 1)
})

const relayId = brandString<SupplierId>('relay')

/** An agent with a connection whose key a test changes, on a daemon that is told of the connections all along. */
function connected() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const key: { value: string | undefined } = { value: 'secret-1' }
  const changed = new Set<() => void>()
  const relay: PaseoSupplier = {
    id: relayId, label: 'Relay', models: [], environment: () => Promise.resolve(key.value === undefined ? undefined : { KEY: key.value }),
  }
  const agent: PaseoAgent = {
    ...loading, suppliers: [relay], followSuppliers: (listener) => { changed.add(listener); return () => { changed.delete(listener) } },
  }
  const end = new AbortController()
  onTestFinished(() => { end.abort() })
  const report = vi.fn()
  const launches = new PaseoLaunches(agent, noResources, doubles.runtime, report)
  const following = launches.follow(end.signal)
  const { calls } = paseo
  const told = () => calls.invokePluginRpc.mock.calls.filter(([, method]) => method === 'connect').map(([, , input]) => (
    (input as { connections: { supplierId: string; starts?: { usual: { environment: object } } }[] }).connections
      .map(({ supplierId, starts }) => [supplierId, starts?.usual.environment])
  ))
  const change = () => { changed.forEach((tell) => { tell() }) }
  return { ...paseo, ...doubles, key, end, report, following, told, change, isFollowed: () => changed.size > 0 }
}

test('the daemon is told of the connections once it is there and as they change, and only then', async () => {
  const { health, key, change, told, end, following, isFollowed } = connected()
  change()
  assert.deepEqual(told(), [])
  health.push({ state: 'online', generation: 1 })
  await vi.waitFor(() => { assert.deepEqual(told(), [[['official', {}], ['relay', { KEY: 'secret-1' }]]]) })
  change()
  key.value = 'secret-2'
  change()
  await vi.waitFor(() => { assert.deepEqual(told().slice(1), [[['official', {}], ['relay', { KEY: 'secret-2' }]]]) })
  key.value = undefined
  change()
  await vi.waitFor(() => { assert.deepEqual(told().at(-1), [['official', {}], ['relay', undefined]]) })
  assert.equal(told().length, 3)
  end.abort()
  await following
  assert.equal(isFollowed(), false)
})

/** @returns What the daemon asks the Host with, once it holds. */
async function asking({ health, calls }: ReturnType<typeof connected>) {
  health.push({ state: 'online', generation: 1 })
  await vi.waitFor(() => { assert.equal(calls.observePluginRpc.mock.calls.length, 1) })
  const [opened] = calls.observePluginRpc.mock.results.map(({ value }) => value as ReturnType<typeof calls.observePluginRpc>)
  const [observer] = vi.mocked(opened!.subscribe).mock.calls[0] ?? []
  const ask = (agentId: string, provider = scripted.provider) => (
    observer?.update({ type: 'plugin.rpc.event', payload: { subscriptionId: 's1', event: { agentId, provider } } } as never)
  )
  const handed = () => calls.invokePluginRpc.mock.calls.map(([, method]) => method).filter(method => method !== 'connect')
  return { ask, handed }
}

test('what a Session brings is handed over when the daemon starts it by itself, for its time alone', async () => {
  const run = connected()
  const { state, calls, report } = run
  const metadata = { 'oa.sessionId': 'oa-1', 'oa.supplierId': 'relay', 'oa.launch': { pluginIds: [], mcpServerIds: [], directories: ['/more'] } }
  state.agents = [agentSnapshot({ metadata, status: 'closed' }), agentSnapshot({ id: 'agent-2', provider: 'another', metadata })]
  const { ask, handed } = await asking(run)
  ask('agent-1')
  await vi.waitFor(() => { assert.deepEqual(handed(), ['supply', 'prepare']) })
  const { sessionId, arguments: words } = calls.invokePluginRpc.mock.lastCall?.[2] as { sessionId: string; arguments: string[] }
  assert.deepEqual([sessionId, words], ['oa-1', ['--on=opus', '--dir=/more']])
  // Another CLI's agent is its own provider's to answer for, and one that is gone nobody's.
  ask('agent-2', 'another')
  ask('agent-3')
  await vi.waitFor(() => { assert.equal(calls.fetchAgent.mock.calls.filter(([id]) => id === 'agent-3').length, 1) })
  assert.deepEqual(handed(), ['supply', 'prepare'])
  assert.equal(report.mock.calls.length, 0)
})

test('a message that waited takes its Session to the connection it names, which is written down once it is there', async () => {
  const run = connected()
  const { state, calls, report } = run
  const there = `${scripted.provider}-0123456789ab`
  const metadata = {
    'oa.sessionId': 'oa-1', 'oa.launch': { pluginIds: [], mcpServerIds: [], directories: ['/more'] },
    'oa.queued.m1': { provider: there, supplierId: 'relay', modeId: 'default' },
  }
  const persistence = { provider: scripted.provider, sessionId: 'before' }
  const agent = agentSnapshot({ metadata, persistence })
  state.agents = [agent]
  const item: QueuedItem = {
    id: 'm1', seq: 1, enqueuedAt: '2026-12-15T00:00:00.000Z', text: 'go on', sender: { kind: 'user' }, held: false, state: 'dispatching',
    providerSwitch: { provider: there, model: 'far' },
  }
  state.queue.items = [item]
  const { ask, handed } = await asking(run)
  ask('agent-1', there)
  await vi.waitFor(() => { assert.deepEqual(handed(), ['supply', 'prepare']) })
  const given = calls.invokePluginRpc.mock.calls.filter(([, method]) => method !== 'connect').map(([, , input]) => input as Record<string, unknown>)
  assert.deepEqual(given.map(({ provider, supplierId }) => [provider, supplierId]), [[there, 'relay'], [there, 'relay']])
  assert.equal(calls.setAgentMetadata.mock.calls.length, 0)
  const switched = { type: 'provider_switch', fromProvider: scripted.provider, toProvider: there, fromModel: 'opus', fromSessionId: 'before' } as const
  state.turns.set('agent-1', [{ item: switched as never }])
  Object.assign(agent, { provider: there, persistence: { provider: there, sessionId: 'after' } })
  await vi.waitFor(() => { assert.equal(calls.setAgentMetadata.mock.calls.length, 1) })
  assert.equal(agent.metadata?.['oa.queued.m1'], undefined)
  assert.deepEqual([supplierIdOf(agent), endedSegments(agent).map(({ agentId, keys }) => [agentId, keys])], ['relay', [[scripted.id, ['before']]]])
  assert.equal(report.mock.calls.length, 0)
})

test('the daemon is told why a Session cannot be started', async () => {
  const run = connected()
  run.key.value = undefined
  run.state.agents = [agentSnapshot({ metadata: { 'oa.sessionId': 'oa-1', 'oa.supplierId': 'relay' }, status: 'closed' })]
  const { ask, handed } = await asking(run)
  ask('agent-1')
  await vi.waitFor(() => { assert.deepEqual(handed(), ['refuse']) })
  assert.deepEqual(run.calls.invokePluginRpc.mock.lastCall?.[2], { agentId: 'agent-1', reason: 'No key is stored for this connection' })
  await vi.waitFor(() => { assert.equal(run.report.mock.calls.length, 1) })
})
