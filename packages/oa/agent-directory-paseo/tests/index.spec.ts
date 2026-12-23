/** The provider the directory registers, and the Cordis plugin that registers it. */
import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentProvider, NativeId, NativeRef, ProviderRegistry } from '@openatelier/agent-contracts/host'
import type { MessageId, OperationId, RequestId } from '@openatelier/agent-contracts/public'
import { apply, inject, name, type PaseoAgents } from '../src/index.ts'
import { agentProvider } from '../src/provider.ts'
import { carriesNothing, noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next, scripted, scriptedKey } from './fake-paseo.ts'

const signal = new AbortController().signal
const operationId = brandString<OperationId>('operation-1')

afterEach(() => { vi.restoreAllMocks() })

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  return { ...paseo, ...doubles }
}

/** The service the plugin provides over these doubles. */
function service(runtime: ReturnType<typeof setup>['runtime'], registry: ProviderRegistry): PaseoAgents {
  const provided: PaseoAgents[] = []
  const provide = (key: string, value: PaseoAgents) => {
    assert.equal(key, name)
    provided.push(value)
  }
  const limits = { windowRows: 200, backlogLimit: 1000, answerTimeoutMs: 15_000 }
  const host = { oaPaseoRuntime: runtime as never, oaProviderRegistry: registry, oaSessionResources: noResources, oaAgentDelegation: { launch: () => ({ url: 'http://127.0.0.1:1/mcp', headers: {} }) }, provide }
  apply(host, limits)
  return provided[0]!
}

test('the provider is one agent of this installation, with every Session action going to the daemon', async () => {
  const { runtime, calls, state } = setup()
  const limits = { windowRows: 7, backlogLimit: 9, answerTimeoutMs: 11 }
  const provider = agentProvider(scripted, runtime, { ...limits, resources: noResources }, vi.fn())
  const { key, instance, agentIds, presentation } = provider
  assert.deepEqual([key, instance, agentIds, presentation], [scriptedKey, 'installation-1', [scripted.id], 'public'])
  const created = await provider.create({ resources: carriesNothing, proposedId: brandString<OaSessionId>('oa-1'), input: { operationId, hostId, agentId: scripted.id, cwd: '/work/project', modeId: 'default' } }, signal)
  assert.equal(created.claimedId, 'oa-1')
  const native: NativeRef = created.native
  state.agents[0]!.status = 'idle'
  const sessions = provider.sessions(signal)[Symbol.asyncIterator]()
  assert.equal((await next(sessions)).kind, 'baseline')
  await sessions.return?.(undefined)
  const catalog = provider.catalog({ hostId }, signal)[Symbol.asyncIterator]()
  assert.equal((await next(catalog)).kind, 'baseline')
  await catalog.return?.(undefined)
  await provider.refresh({ hostId }, signal)
  assert.equal(calls.refreshProvidersSnapshot.mock.calls.length, 1)
  const channel = provider.channel!
  assert.equal((await channel.send(native, { operationId, prompt: [{ type: 'text', text: 'hi' }] }, brandString<MessageId>('m1'), signal)).status, 'accepted')
  const conversation = channel.follow(native, undefined, signal)[Symbol.asyncIterator]()
  assert.equal((await next(conversation)).kind, 'baseline')
  assert.equal(calls.fetchAgentTimeline.mock.calls.at(-1)?.[1].limit, 7)
  await conversation.return?.(undefined)
  state.agents[0]!.pendingPermissions = [{ id: 'p1', provider: scripted.provider, name: 'Bash', kind: 'tool', detail: { type: 'shell', command: 'ls', cwd: '/w' } }]
  await channel.respond(native, brandString<RequestId>('p1'), { kind: 'permission', optionId: 'p1:allow' }, signal)
  assert.equal(calls.respondToPermissionAndWait.mock.calls[0]?.[3], 11)
  await channel.cancel(native, signal)
  assert.deepEqual(calls.cancelAgent.mock.calls, [[native.id]])
  await provider.mutate(native, { kind: 'archive' }, signal)
  assert.deepEqual(calls.archiveAgent.mock.calls, [[native.id]])
})

test('an agent is registered until its module ends the registration, with the default sizes and waits', async () => {
  const { runtime, calls, state } = setup()
  assert.deepEqual([name, inject], ['oaPaseoAgents', ['oaPaseoRuntime', 'oaProviderRegistry', 'oaSessionResources', 'oaAgentDelegation']])
  const registered: AgentProvider[] = []
  const unregister = vi.fn()
  const registry: ProviderRegistry = { register: (provider) => { registered.push(provider); return unregister } }
  const agents = service(runtime, registry)
  assert.equal(registered.length, 0)
  const dispose = agents.register(scripted)
  const [provider] = registered
  assert.ok(provider?.channel)
  assert.equal(provider.key, scriptedKey)
  state.agents = [agentSnapshot({ pendingPermissions: [{ id: 'p1', provider: scripted.provider, name: 'Bash', kind: 'tool', detail: { type: 'shell', command: 'ls', cwd: '/w' } }] })]
  const native: NativeRef = { provider: provider.key, instance: provider.instance, id: brandString<NativeId>('agent-1') }
  const conversation = provider.channel.follow(native, undefined, signal)[Symbol.asyncIterator]()
  await next(conversation)
  assert.equal(calls.fetchAgentTimeline.mock.calls.at(-1)?.[1].limit, 200)
  await conversation.return?.(undefined)
  await provider.channel.respond(native, brandString<RequestId>('p1'), { kind: 'permission', optionId: 'p1:allow' }, signal)
  assert.equal(calls.respondToPermissionAndWait.mock.calls[0]?.[3], 15_000)
  dispose()
  assert.equal(unregister.mock.calls.length, 1)
})

test('a check that fails on a live connection becomes a Host warning, wrapped when it is not an error', async () => {
  const { runtime, calls } = setup()
  const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  const registered: AgentProvider[] = []
  const registry: ProviderRegistry = { register: (provider) => { registered.push(provider); return () => {} } }
  service(runtime, registry).register(scripted)
  for (const failure of [new Error('inspection broke'), 'not an error']) {
    calls.inspectProviderInstallation.mockRejectedValueOnce(failure)
    const catalog = registered[0]!.catalog({ hostId }, signal)[Symbol.asyncIterator]()
    let entry = await next(catalog)
    while (!(entry.kind === 'upsert' && entry.entry.availability === 'error')) {
      entry = await next(catalog)
    }
    await catalog.return?.(undefined)
  }
  const warnings = warn.mock.calls.map(([warning]) => warning)
  assert.equal((warnings[0] as Error).message, 'inspection broke')
  assert.deepEqual([(warnings[1] as Error).message, (warnings[1] as Error).cause], ['Agent check failure', 'not an error'])
})
