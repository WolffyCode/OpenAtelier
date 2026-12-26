/** Sessions on another connection: what is offered, what the daemon is handed first, and what a removed connection leaves. */
import assert from 'node:assert/strict'
import { storeProvider } from '@openatelier/paseo-runtime/supplier-names'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeSession } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CreateInput, MessageId, OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent, PaseoSupplier } from '../src/agent.ts'
import { agentEntry } from '../src/catalog.ts'
import { PaseoOptions } from '../src/options.ts'
import { ProviderFailure } from '../src/failure.ts'
import { PaseoSessions } from '../src/sessions.ts'
import { connectedOf, connectionOf, hasOwnSignIn, ownProviderOf, ownProvidersOf, sharesSessions, supplierEntries, supplierFindings, supply } from '../src/suppliers.ts'
import { carriesNothing } from '../../agent-directory/tests/support/extensions.ts'
import { fakePaseo, fakeRuntime, hostId, next, noLaunches, providerSnapshot, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
const relayId = brandString<SupplierId>('relay')
const cwd = '/work/project'
const level = { id: 'low', label: 'Low', description: '' }
const operationId = brandString<OperationId>('operation-1')

/** A connection whose key a test stores, changes or removes. */
function connection(key: { value: string | undefined }): PaseoSupplier {
  return {
    id: relayId, label: 'Relay', defaultModelId: 'small',
    models: [{ id: 'small', label: 'Small', description: '', strengths: [level] }, { id: 'large', label: 'Large', description: '', strengths: [] }],
    environment: () => Promise.resolve(key.value === undefined ? undefined : { KEY: key.value }),
  }
}

test('Claude connections offer off only for models the runtime can run with thinking disabled', () => {
  const off = { id: 'off', label: 'Off', description: '' }
  const relay = connection({ value: 'key' })
  const models = relay.models.map(model => ({ ...model, strengths: [off, level], defaultStrengthId: 'off' }))
  const agent: PaseoAgent = { ...scripted, disablesOnlyKnown: true, suppliers: [{ ...relay, models }] }
  const offered = supplierEntries(agent, providerSnapshot()).find(entry => entry.id === relayId)?.models[0]
  assert.deepEqual(offered?.strengths, [level])
  assert.equal(offered?.defaultStrengthId, undefined)
})

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const key: { value: string | undefined } = { value: 'secret-1' }
  const agent: PaseoAgent = { ...scripted, suppliers: [connection(key)] }
  const sessionsOf = (definition: PaseoAgent) => {
    const instance = brandString<InstanceId>('installation-1')
    return new PaseoSessions(
      doubles.runtime, instance, definition, new PaseoOptions(doubles.runtime, instance, definition, noLaunches),
      { launches: noLaunches, report: () => {}, claims: new Map(), agents: [definition] },
    )
  }
  const create = (choices: Partial<CreateInput> = {}) => sessionsOf(agent).create({
    resources: carriesNothing, proposedId: brandString<OaSessionId>('oa-1'),
    input: { operationId, hostId, agentId: agent.id, cwd, supplierId: relayId, ...choices },
  }, signal)
  const send = ({ native }: NativeSession, definition = agent) =>
    sessionsOf(definition).send(native, { operationId, prompt: [{ type: 'text', text: 'hi' }] }, brandString<MessageId>('m1'), signal)
  return { ...paseo, ...doubles, key, agent, sessionsOf, create, send }
}
const supplied = (key: string) => ['openatelier-suppliers', 'supply', { provider: 'scripted', supplierId: 'relay', environment: { KEY: key } }]

test('a Session on another connection gets its current key before it is created and before each message', async () => {
  const { calls, key, create, send, state } = setup()
  const session = await create({ strengthId: 'low' })
  assert.deepEqual([session.supplierId, session.modelId, session.actions.includes('send')], ['relay', 'small', true])
  assert.deepEqual(calls.createAgent.mock.calls[0]?.[0].metadata, {
    'oa.sessionId': 'oa-1', 'oa.chosenMode': 'default', 'oa.supplierId': 'relay', 'oa.launch': { pluginIds: [], mcpServerIds: [], directories: [] },
  })
  const supplies = () => calls.invokePluginRpc.mock.calls.filter(([, method]) => method === 'supply')
  assert.deepEqual(supplies(), [supplied('secret-1')])
  key.value = 'secret-2'
  state.agents[0]!.status = 'idle'
  assert.equal((await send(session)).status, 'accepted')
  assert.deepEqual(supplies()[1], supplied('secret-2'))
  assert.ok(!JSON.stringify(state.agents).includes('secret'))
})

test('a key is not handed over where the connection says so, and the user is told why', async () => {
  const { calls, agent, sessionsOf, create, state } = setup()
  const session = await create()
  state.agents[0]!.status = 'idle'
  calls.invokePluginRpc.mockClear()
  const keyRisk = { handsOn: [{ file: '/work/settings', settings: ['env'] }], unreadable: [] }
  const refusalIn = vi.fn((directory: string) => Promise.resolve(directory === cwd ? { keyRisk } : undefined))
  const careful = sessionsOf({ ...agent, suppliers: agent.suppliers.map(supplier => ({ ...supplier, refusalIn })) })
  const sending = careful.send(session.native, { operationId, prompt: [{ type: 'text', text: 'hi' }] }, brandString<MessageId>('m1'), signal)
  await assert.rejects(sending, { code: 'unsupported', keyRisk })
  assert.deepEqual(calls.invokePluginRpc.mock.calls, [])
  assert.deepEqual(calls.sendAgentMessage.mock.calls, [])
})

test('without a key, and when the key could not be handed over, nothing is created or sent', async () => {
  const { calls, key, create, send, state } = setup()
  const session = await create()
  state.agents[0]!.status = 'idle'
  key.value = undefined
  await assert.rejects(create(), { code: 'login-required' })
  await assert.rejects(send(session), { code: 'login-required' })
  key.value = 'secret-1'
  calls.invokePluginRpc.mockRejectedValueOnce(new Error('plugin stopped'))
  await assert.rejects(send(session), /plugin stopped/)
  assert.deepEqual([calls.createAgent.mock.calls.length, calls.sendAgentMessage.mock.calls.length], [1, 0])
})

test('only what a connection offers can be chosen for it, and the account\'s models are not', async () => {
  const { calls, create } = setup()
  for (const choices of [{ modelId: 'opus' }, { modelId: 'large', strengthId: 'low' }, { supplierId: brandString<SupplierId>('other') }]) {
    await assert.rejects(create(choices), { code: 'invalid' }, JSON.stringify(choices))
  }
  assert.equal(calls.createAgent.mock.calls.length, 0)
})

test('a Session whose connection was removed keeps its history, says so and takes no message', async () => {
  const { create, send, sessionsOf, state, calls } = setup()
  const session = await create()
  state.agents[0]!.status = 'idle'
  const frames = sessionsOf(scripted).follow(signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.deepEqual(baseline.kind === 'baseline' && baseline.entries.map(({ problem, actions, supplierId }) => [problem, actions, supplierId]), [
    ['supplier-removed', ['follow', 'earlier', 'search', 'follow-task', 'fork', 'configure', 'move', 'stop-task', 'archive-task', 'rename', 'archive'], 'relay'],
  ])
  await frames.return?.(undefined)
  await assert.rejects(send(session, scripted), { code: 'unsupported' })
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
})

test('the catalog lists the account first, says what is missing, and offers creation while any connection works', async () => {
  const key: { value: string | undefined } = { value: 'secret' }
  const agent: PaseoAgent = { ...scripted, suppliers: [connection(key)] }
  const shown = async (snapshot = providerSnapshot()) => {
    const suppliers = await supplierFindings(agent, cwd)
    const check = { installation: { availability: 'installed' as const }, suppliers, personas: [], settingsProblems: [] }
    const { suppliers: listed, defaults, capabilities } = agentEntry(agent, { hostId, cwd }, snapshot, check)
    return [listed.map(({ id, official, status, problem }) => [id, official, status, problem]), defaults.supplierId, capabilities.includes('create')]
  }
  const account = ['official', true, 'ready', undefined]
  const relay = ['relay', false, 'ready', undefined]
  assert.deepEqual(await shown(), [[account, relay], 'official', true])
  assert.deepEqual(await shown(providerSnapshot({ models: [] })), [[relay], 'relay', true])
  key.value = undefined
  assert.deepEqual(await shown(), [[account, ['relay', false, 'ready', 'key-missing']], 'official', true])
})

test('a connection with a command of its own is a provider of the daemon, and a Session remembers where its history is', async () => {
  const { calls, agent, sessionsOf } = setup()
  const places = { AGENT_HOME: '/accounts/7' }
  const provider = storeProvider(agent.provider, places, relayId)
  const command = ['/bin/launcher', '--org', '7'] as const
  const launching: PaseoAgent = { ...agent, suppliers: agent.suppliers.map(supplier => ({ ...supplier, command, places })) }
  await sessionsOf(launching).create({
    resources: carriesNothing, proposedId: brandString<OaSessionId>('oa-1'), input: { operationId, hostId, agentId: agent.id, cwd, supplierId: relayId },
  }, signal)
  assert.deepEqual(calls.invokePluginRpc.mock.calls[0]?.[2], { provider, supplierId: 'relay', environment: { KEY: 'secret-1' } })
  // The daemon keeps Sessions of another place apart, and archives one where its provider keeps it.
  assert.equal(calls.createAgent.mock.calls[0]?.[0].provider, provider)
  assert.deepEqual(calls.createAgent.mock.calls[0]?.[0].metadata['oa.places'], places)
  assert.deepEqual([hasOwnSignIn(launching, relayId), hasOwnSignIn(agent, relayId)], [true, false])
})

test('a Session from before its connection was a provider of its own gets the command handed over, and may go on with another', async () => {
  const places = { AGENT_HOME: '/accounts/7' }
  const command = ['/bin/launcher', '--org', '7'] as const
  const work: PaseoSupplier = { ...connection({ value: 'secret-1' }), command, places }
  const second: PaseoSupplier = { ...work, id: brandString<SupplierId>('second'), command: ['/bin/launcher', '--org', '8'] }
  const agent: PaseoAgent = { ...scripted, suppliers: [work, second] }
  const handed: unknown[] = []
  const kept: unknown[][] = []
  const guard = { run: async (use: (client: object) => unknown) => {
    const value = await use({ invokePluginRpc: (_plugin: string, _method: string, input: unknown) => { handed.push(input) } })
    return { take: () => value }
  } } as never
  const runtime = { setConnections: async (...given: unknown[]) => { kept.push(given) } }
  const own = storeProvider(agent.provider, places, work.id)
  for (const provider of [agent.provider, storeProvider(agent.provider, places), own]) {
    await supply(guard, runtime, agent, work, { provider, cwd })
  }
  assert.deepEqual(handed.map(input => (input as { command?: unknown }).command), [command, command, undefined])
  assert.deepEqual(kept[0], [agent.provider, ownProvidersOf(agent)])
  const metadata = { 'oa.supplierId': work.id, 'oa.places': places }
  const goesOn = (provider: string) => [work, second].map(({ id }) => sharesSessions(agent, { provider, metadata }, id))
  assert.deepEqual([goesOn(agent.provider), goesOn(storeProvider(agent.provider, places))], [[true, true], [true, true]])
  assert.deepEqual(goesOn(own), [true, false])
})

test('the connection the deployment chose is told before anything else is known of the agent', () => {
  const { agent } = setup()
  const installation = { availability: 'not-installed' as const }
  const check = { installation, suppliers: new Map(), personas: [], settingsProblems: [] }
  const defaultsOf = (definition: PaseoAgent) => [
    agentEntry(definition, { hostId, cwd }, undefined, undefined), agentEntry(definition, { hostId, cwd }, providerSnapshot(), undefined),
    agentEntry(definition, { hostId, cwd }, providerSnapshot(), check),
  ].map(({ defaults }) => defaults)
  const chosen = { supplierId: 'relay', isSupplierSet: true }
  assert.deepEqual(defaultsOf({ ...agent, defaultSupplierId: relayId }), [chosen, chosen, chosen])
  assert.deepEqual(defaultsOf(agent), Array.from({ length: 3 }, () => ({ isSupplierSet: false })))
})

test('a new Session starts on the connection the deployment chose, with its defaults', async () => {
  const { calls, agent, sessionsOf } = setup()
  const [relay] = agent.suppliers
  assert.ok(relay)
  const models = relay.models.map(model => (model.id === 'small' ? { ...model, defaultStrengthId: 'low' } : model))
  const definition: PaseoAgent = { ...agent, defaultSupplierId: relayId, suppliers: [{ ...relay, models }] }
  await sessionsOf(definition).create({
    resources: carriesNothing, proposedId: brandString<OaSessionId>('oa-1'), input: { operationId, hostId, agentId: agent.id, cwd },
  }, signal)
  const { model, thinkingOptionId, metadata } = calls.createAgent.mock.calls[0]![0]
  assert.deepEqual([model, thinkingOptionId, metadata['oa.supplierId']], ['small', 'low', 'relay'])
  const suppliers = await supplierFindings(definition, cwd)
  const check = { installation: { availability: 'installed' as const }, suppliers, personas: [], settingsProblems: [] }
  const entry = agentEntry(definition, { hostId, cwd }, providerSnapshot(), check)
  assert.deepEqual([entry.defaults.supplierId, entry.defaults.isSupplierSet], ['relay', true])
})

test('a Session is not gone on with once its connection keeps its Sessions in another directory', () => {
  const { agent } = setup()
  const [relay] = agent.suppliers
  const kept = { 'oa.supplierId': 'relay', 'oa.places': { AGENT_HOME: '/accounts/7' } }
  const keeping = (places?: Record<string, string>): PaseoAgent => ({ ...agent, suppliers: [{ ...relay!, ...(places ? { places } : {}) }] })
  assert.equal(connectionOf(keeping({ AGENT_HOME: '/accounts/7' }), { provider: 'scripted', metadata: kept })?.id, relayId)
  for (const places of [{ AGENT_HOME: '/accounts/8' }, undefined]) {
    assert.throws(() => connectionOf(keeping(places), { provider: 'scripted', metadata: kept }), (error: unknown) => (
      error instanceof ProviderFailure && error.code === 'unsupported' && /another directory/u.test(error.reason ?? '') && !error.reason?.includes('/accounts')
    ))
  }
  // One from before this was remembered goes on.
  assert.equal(connectionOf(keeping({ AGENT_HOME: '/accounts/8' }), { provider: 'scripted', metadata: { 'oa.supplierId': 'relay' } })?.id, relayId)
})

test('a Session goes on only where its connection keeps its Sessions now', () => {
  const place = { environment: () => Promise.resolve({}), places: { HOME_OF: '/other' } }
  const agent = { suppliers: [], place } as never as Parameters<typeof connectionOf>[0]
  const at = (places?: Record<string, string>) => ({ provider: 'scripted', metadata: places === undefined ? {} : { 'oa.places': places } })
  assert.equal(connectionOf(agent, at({ HOME_OF: '/other' })), undefined)
  assert.throws(() => connectionOf(agent, at()), /keeps its Sessions elsewhere/u)
  assert.throws(() => connectionOf({ suppliers: [] } as never, at({ HOME_OF: '/other' })), /keeps its Sessions elsewhere/u)
})

test('every connection is a provider the daemon lists by its name and models, apart from others in the same place', () => {
  const key = { value: 'secret-1' }
  const relay = connection(key)
  const places = { AGENT_HOME: '/accounts/7' }
  const kept: PaseoSupplier = { ...relay, id: brandString<SupplierId>('kept'), label: 'Kept', places, isUnlisted: true }
  const launched: PaseoSupplier = { ...kept, id: brandString<SupplierId>('launched'), label: 'Launched', command: ['/bin/launcher'], isUnlisted: false }
  const broken: PaseoSupplier = { ...relay, id: brandString<SupplierId>('broken'), fault: 'no address' }
  const agent: PaseoAgent = { ...scripted, disablesOnlyKnown: true, suppliers: [relay, kept, launched, broken] }
  const providers = ownProvidersOf(agent)
  assert.deepEqual(providers.map(({ label, supplierId, places: at, command }) => [label, supplierId, at, command]), [
    ['Relay', 'relay', {}, undefined], ['Kept', undefined, places, undefined], ['Launched', 'launched', places, ['/bin/launcher']],
  ])
  assert.match(providers[1]!.description, /turned this connection off/u)
  const listed = providers[0]!.models?.map(({ id, isDefault, thinkingOptions }) =>
    [id, isDefault, thinkingOptions?.map(option => option.id)])
  assert.deepEqual(listed, [
    ['small', true, ['low']], ['large', false, []],
  ])
  const ids = [undefined, relay, kept, launched].map(supplier => ownProviderOf(agent, supplier))
  assert.equal(new Set(ids).size, 4)
  assert.equal(ids[0], 'scripted')
  // In another directory of its own the agent's own account is one of them, and the daemon asks its command for the models.
  const moved: PaseoAgent = { ...agent, place: { environment: () => Promise.resolve({}), places: { AGENT_HOME: '/other' } } }
  assert.deepEqual([ownProvidersOf(moved)[0]?.places, ownProvidersOf(moved)[0]?.models], [{ AGENT_HOME: '/other' }, undefined])
  assert.notEqual(ownProviderOf(moved, undefined), 'scripted')
  assert.notEqual(ownProviderOf(moved, relay), ownProviderOf(moved, undefined))
})

test('the daemon gets with each connection what a start on it takes, by the model where that differs, and nothing without its key', async () => {
  const key: { value: string | undefined } = { value: 'secret-1' }
  const relay: PaseoSupplier = {
    ...connection(key),
    environment: (modelId) => {
      const window = modelId === 'large' ? { WINDOW: '9' } : {}
      return Promise.resolve(key.value === undefined ? undefined : { KEY: key.value, ...window })
    },
  }
  const agent: PaseoAgent = {
    ...scripted, suppliers: [relay], launchArguments: ({ supplierId }) => [`--by=${supplierId}`], launchSettings: id => id === 'relay' ? '{"a":1}' : undefined,
  }
  const [own, told] = await connectedOf(agent)
  assert.deepEqual(own, {
    provider: 'scripted', supplierId: 'official', label: scripted.label, isOffered: true, starts: { usual: { environment: {}, arguments: ['--by=official'] }, byModel: {} },
  })
  const start = { environment: { KEY: 'secret-1' }, arguments: ['--by=relay'] }
  assert.deepEqual(told, {
    provider: ownProviderOf(agent, relay), supplierId: 'relay', label: 'Relay', isOffered: true, settings: '{"a":1}',
    starts: { usual: start, byModel: { large: { ...start, environment: { KEY: 'secret-1', WINDOW: '9' } } } },
  })
  key.value = undefined
  assert.equal((await connectedOf(agent))[1]?.starts, undefined)
  assert.equal((await connectedOf({ ...agent, ownAccount: { position: 0, isUnlisted: true } }))[0]?.isOffered, false)
})
