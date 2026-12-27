/** What can be changed about a Session, and changing it. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SupplierId } from '@openatelier/agent-contracts/public'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Controls } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { configOptions, PaseoOptions } from '../src/options.ts'
import { ProfileStore } from '../src/profiles.ts'
import { ownProviderOf } from '../src/suppliers.ts'
import { supplierIdOf } from '../src/standing.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, noLaunches, providerSnapshot, scripted, scriptedKey } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const signal = new AbortController().signal
const controls: Controls = [
  { type: 'toggle', key: 'quick', label: 'Quick', defaultValue: true },
  { type: 'toggle', key: 'loud', label: 'Loud', description: 'Say more' },
  { type: 'select', key: 'tone', label: 'Tone', choices: [{ value: 'dry', label: 'Dry' }] },
]

function setup() {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot({ controls })]
  return { ...paseo, options: new PaseoOptions(runtime, instance, scripted, noLaunches) }
}

const failsWith = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code
const values = (options: readonly { id: string; currentValue: unknown }[]) => options.map(({ id, currentValue }) => [id, currentValue])

test('a Session has its mode, model and thinking level, then the switches with a value', () => {
  const strengths = [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High', isDefault: true }]
  const provider = providerSnapshot({ models: [{ provider: 'scripted', id: 'opus', label: 'Opus', isDefault: true, thinkingOptions: strengths }] })
  const options = configOptions(scripted, agentSnapshot({ controls, thinkingOptionId: 'low', options: { loud: true } }), provider)
  assert.deepEqual(values(options), [['mode', 'default'], ['model', 'opus'], ['thought_level', 'low'], ['quick', true], ['loud', true], ['plan_mode', false]])
  assert.deepEqual(options.map(({ category }) => category), ['mode', 'model', 'thought_level', 'speed', undefined, 'planning'])
  // What is in use stays listed when the daemon no longer offers it.
  const gone = configOptions(scripted, agentSnapshot({ currentModeId: 'old' }), providerSnapshot())[0]
  assert.deepEqual(gone?.type === 'select' && gone.options.map(({ value }) => value), ['old', 'default'])
  assert.deepEqual(configOptions(scripted, agentSnapshot({ model: null, currentModeId: null, availableModes: [] }), undefined), [])
})

test('each change reaches the daemon by its own call, and answers with everything as it is then', async () => {
  const { options, calls, state } = setup()
  const heard = vi.fn()
  const leave = options.watch('agent-1', heard)
  state.entries = [providerSnapshot({ modes: [{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }] })]
  assert.deepEqual(values(await options.configure(native, { configId: 'mode', value: 'fast' }, signal))[0], ['mode', 'fast'])
  assert.deepEqual(values(await options.configure(native, { configId: 'model', value: 'sonnet' }, signal))[1], ['model', 'sonnet'])
  assert.deepEqual(values(await options.configure(native, { configId: 'quick', value: false }, signal))[2], ['quick', false])
  assert.deepEqual([calls.setAgentMode, calls.setAgentModel, calls.setAgentOptions].map(call => call.mock.calls), [
    [['agent-1', 'fast']], [['agent-1', 'sonnet']], [['agent-1', { quick: false }]],
  ])
  assert.equal(heard.mock.calls.length, 3)
  leave()
  await options.configure(native, { configId: 'mode', value: 'default' }, signal)
  assert.equal(heard.mock.calls.length, 3)
})

test('only an offered value of an offered option is sent, and a lost answer is an unknown outcome', async () => {
  const { options, calls, state } = setup()
  for (const change of [{ configId: 'mode', value: 'root' }, { configId: 'mode', value: 'plan' }, { configId: 'quick', value: 'yes' }, { configId: 'none', value: true }]) {
    await assert.rejects(options.configure(native, change, signal), failsWith('invalid'))
  }
  assert.equal(calls.setAgentMode.mock.calls.length + calls.setAgentOptions.mock.calls.length, 0)
  calls.setAgentMode.mockRejectedValueOnce(new Error('socket closed'))
  await assert.rejects(options.configure(native, { configId: 'mode', value: 'default' }, signal), failsWith('unknown-result'))
  await assert.rejects(options.configure({ ...native, instance: brandString<InstanceId>('other') }, { configId: 'mode', value: 'default' }, signal), failsWith('not-found'))
  state.agents = []
  await assert.rejects(options.configure(native, { configId: 'mode', value: 'default' }, signal), failsWith('not-found'))
})

test('a Session not created yet offers the switches of its model in its directory', async () => {
  const { options, calls, state } = setup()
  state.controls = controls
  const query = { hostId, agentId: scripted.id }
  assert.deepEqual(values(await options.draft({ ...query, cwd: '/work', modelId: 'opus' }, signal)), [['quick', true], ['loud', false], ['plan_mode', false]])
  assert.deepEqual(calls.listProviderControls.mock.calls, [[{ provider: 'scripted', cwd: '/work', model: 'opus' }]])
  await assert.rejects(options.draft(query, signal), failsWith('invalid'))
  state.controlsError = 'no command'
  await assert.rejects(options.draft({ ...query, cwd: '/work' }, signal), failsWith('offline'))
})

test('a daemon that has not looked at the directory yet is waited for, and is not taken for an agent without modes', async () => {
  const { options, calls, state } = setup()
  const { models: _models, modes: _modes, ...unread } = providerSnapshot({ status: 'loading' })
  const query = { hostId, agentId: scripted.id, cwd: '/work' }
  state.entries = [unread]
  state.loaded = [providerSnapshot()]
  assert.deepEqual(values(await options.draft(query, signal)), [['plan_mode', false]])
  assert.deepEqual(calls.listProviderModes.mock.calls, [['scripted', { cwd: '/work' }]])
  state.entries = [unread]
  await options.configure(native, { configId: 'model', value: 'sonnet' }, signal)
  assert.deepEqual(calls.setAgentModel.mock.calls, [['agent-1', 'sonnet']])
  // The modes are known without it, so nothing waits: neither the change nor what is asked of the Session after it.
  state.entries = [unread]
  calls.listProviderModes.mockReturnValue(new Promise(() => {}))
  await options.configure(native, { configId: 'mode', value: 'default' }, signal)
  await options.configure(native, { configId: 'mode', value: 'default' }, signal)
  assert.equal(calls.setAgentMode.mock.calls.length, 2)
  calls.listProviderModes.mockReset()
  calls.listProviderModes.mockImplementation(async () => {
    state.entries = state.loaded ?? state.entries
    return {}
  })
  for (const status of ['error', 'loading'] as const) {
    state.entries = [unread]
    state.loaded = [{ ...unread, status }]
    await assert.rejects(options.draft(query, signal), failsWith('offline'))
  }
})

/** @returns The connection an agent's metadata puts its Session on. */
function connectionIn({ calls }: ReturnType<typeof fakePaseo>): unknown {
  const [agentId, patch] = calls.setAgentMetadata.mock.lastCall!
  return [agentId, supplierIdOf({ provider: scripted.provider, metadata: patch })]
}

test('a Session whose connection was removed can only be moved to one that finds its history, and stays marked when that fails', async () => {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const { calls, state } = paseo
  const place = { HOME_OF_AGENT: '/other' }
  state.agents = [agentSnapshot({ metadata: { 'oa.supplierId': 'gone', 'oa.places': place } })]
  const apart = new PaseoOptions(runtime, instance, scripted, noLaunches)
  await assert.rejects(apart.configure(native, { configId: 'supplier', value: 'official' }, signal), failsWith('unsupported'))
  state.agents = [agentSnapshot({ metadata: { 'oa.supplierId': 'gone' } })]
  const options = new PaseoOptions(runtime, instance, scripted, noLaunches)
  await assert.rejects(options.configure(native, { configId: 'mode', value: 'default' }, signal), failsWith('unsupported'))
  calls.refreshAgent.mockRejectedValueOnce(new Error('no process'))
  await assert.rejects(options.configure(native, { configId: 'supplier', value: 'official' }, signal), failsWith('offline'))
  assert.deepEqual(connectionIn(paseo), ['agent-1', 'gone'])
  const moved = await options.configure(native, { configId: 'supplier', value: 'official' }, signal)
  assert.equal(supplierIdOf(state.agents[0]!), 'official')
  assert.ok(!moved.some(({ id }) => id === 'supplier'))
})

test('a reader of a Session is told when the connections are others, as one may be there to go on with', () => {
  const changes = new Set<() => void>()
  const followSuppliers = (changed: () => void) => {
    changes.add(changed)
    return () => { changes.delete(changed) }
  }
  const options = new PaseoOptions(fakeRuntime(fakePaseo().client).runtime, instance, { ...scripted, followSuppliers }, noLaunches)
  const told = vi.fn()
  const stop = options.watch('agent-1', told)
  changes.forEach((changed) => { changed() })
  assert.equal(told.mock.calls.length, 1)
  stop()
  changes.forEach((changed) => { changed() })
  assert.equal(told.mock.calls.length, 1)
})

test('a Session moves to another connection between turns, on that one\'s model, and goes back when the agent does not start', async () => {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const relay = {
    id: brandString<SupplierId>('relay'), label: 'Relay', models: [{ id: 'glm', label: 'GLM', description: '', strengths: [] }],
    environment: () => Promise.resolve({ KEY: 'k' }),
  }
  const options = new PaseoOptions(runtime, instance, { ...scripted, suppliers: [relay] }, noLaunches)
  const { calls, state } = paseo
  state.agents = [agentSnapshot()]
  const moved = await options.configure(native, { configId: 'supplier', value: 'relay' }, signal)
  assert.deepEqual(values(moved), [['mode', 'default'], ['supplier', 'relay'], ['model', 'glm'], ['plan_mode', false]])
  const steps = [calls.invokePluginRpc, calls.setAgentMetadata, calls.refreshAgent, calls.setAgentModel]
  const order = steps.map(call => call.mock.invocationCallOrder[0]!)
  assert.deepEqual(order, order.toSorted((a, b) => a - b))
  const fixed = new PaseoOptions(runtime, instance, { ...scripted, suppliers: [{ ...relay, places: { HOME_OF_AGENT: '/other' } }] }, noLaunches)
  await assert.rejects(fixed.configure(native, { configId: 'supplier', value: 'official' }, signal), failsWith('unsupported'))
  assert.ok(!(await fixed.configure(native, { configId: 'mode', value: 'default' }, signal)).some(({ id }) => id === 'supplier'))
  // A key may have changed, and the daemon may start the agent for any change.
  await options.configure(native, { configId: 'mode', value: 'default' }, signal)
  assert.equal(calls.invokePluginRpc.mock.calls.length, 3)
  await options.configure(native, { configId: 'supplier', value: 'official' }, signal)
  assert.deepEqual(connectionIn(paseo), ['agent-1', 'official'])
  calls.refreshAgent.mockRejectedValueOnce(new Error('no process'))
  await assert.rejects(options.configure(native, { configId: 'supplier', value: 'relay' }, signal), failsWith('offline'))
  assert.deepEqual(connectionIn(paseo), ['agent-1', 'official'])
  // On the new connection the earlier model is unknown, so everything goes back when the model does not take.
  calls.setAgentModel.mockRejectedValueOnce(new Error('unknown model'))
  await assert.rejects(options.configure(native, { configId: 'supplier', value: 'relay' }, signal), failsWith('offline'))
  assert.deepEqual(connectionIn(paseo), ['agent-1', 'official'])
  assert.deepEqual(calls.setAgentModel.mock.lastCall, ['agent-1', 'opus'])
  assert.ok(calls.refreshAgent.mock.invocationCallOrder.at(-1)! > calls.setAgentMetadata.mock.invocationCallOrder.at(-1)!)
  state.agents = [agentSnapshot({ status: 'running' })]
  await assert.rejects(options.configure(native, { configId: 'supplier', value: 'relay' }, signal), failsWith('busy'))
})

test('a shared-session profile reconnects before applying its model, permission, effort and fast mode together', async () => {
  const { state, calls, client } = fakePaseo()
  const { runtime } = fakeRuntime(client)
  const relay = {
    id: brandString<SupplierId>('relay'), label: 'GLM',
    models: [{ id: 'glm', label: 'GLM', description: '', strengths: [{ id: 'high', label: 'High', description: '' }] }],
    environment: () => Promise.resolve({ KEY: 'k' }),
  }
  const agent = { ...scripted, suppliers: [relay] }
  const options = new PaseoOptions(runtime, instance, agent, noLaunches)
  state.agents = [agentSnapshot()]
  state.controls = [{ type: 'toggle', key: 'fast_mode', label: 'Fast', defaultValue: false }]
  const entry = {
    id: 'fast', name: 'Fast', provider: ownProviderOf(agent, relay), model: 'glm',
    modeId: 'default', thinkingOptionId: 'high', options: { fast_mode: true },
  }
  const config = { agentProfiles: [entry] }
  calls.getDaemonConfig.mockResolvedValue({ requestId: 'profile', config })
  const profileClient = { getDaemonConfig: async () => ({ config }), patchDaemonConfig: async () => ({ config }) }
  const store = new ProfileStore({ ...runtime, acquire: async signal => ({ ...await runtime.acquire(signal), client: profileClient }) })
  const [profile] = await store.access({ kind: 'list' }, { resolve: async () => assert.fail(), controls: async () => [] }, signal)
  assert.ok(profile)
  await options.applyProfile(native, profile, signal)
  assert.equal(supplierIdOf(state.agents[0]!), 'relay')
  assert.ok(calls.refreshAgent.mock.invocationCallOrder[0]! < calls.applyAgentConfig.mock.invocationCallOrder[0]!)
  assert.deepEqual(calls.applyAgentConfig.mock.calls, [[native.id, {
    modelId: 'glm', modeId: 'default', thinkingOptionId: 'high', options: { fast_mode: true },
  }, { expectedProvider: scripted.provider }]])
  assert.equal(calls.switchAgentProvider.mock.calls.length, 0)
})
