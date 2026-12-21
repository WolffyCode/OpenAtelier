/** The provider the directory registers, and the Cordis plugin that registers it. */
import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentProvider, NativeId, NativeRef, ProviderRegistry } from '@openatelier/agent-contracts/host'
import type { MessageId, OperationId, RequestId } from '@openatelier/agent-contracts/public'
import { claudeCodeId } from '../src/catalog.ts'
import { ProviderFailure } from '../src/failure.ts'
import { apply, claudeProvider, inject, name } from '../src/index.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next } from './fake-paseo.ts'

const signal = new AbortController().signal
const operationId = brandString<OperationId>('operation-1')

afterEach(() => { vi.restoreAllMocks() })

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  return { ...paseo, ...doubles }
}

test('the provider is Claude Code of this installation, with every Session action going to the daemon', async () => {
  const { runtime, calls, state } = setup()
  const provider = claudeProvider(runtime, { windowRows: 7, backlogLimit: 9, answerTimeoutMs: 11, claudeConfigDirectory: '/none' }, vi.fn())
  assert.deepEqual([provider.key, provider.instance, provider.agentIds, provider.presentation], ['paseo', 'installation-1', [claudeCodeId], 'public'])
  const created = await provider.create({ resources: { plugins: [], mcpServers: [], instructions: '' }, proposedId: brandString<OaSessionId>('oa-1'), input: { operationId, hostId, agentId: claudeCodeId, cwd: '/work/project', modeId: 'default' } }, signal)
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
  state.agents[0]!.pendingPermissions = [{ id: 'p1', provider: 'claude', name: 'Bash', kind: 'tool', detail: { type: 'shell', command: 'ls', cwd: '/w' } }]
  await channel.respond(native, brandString<RequestId>('p1'), { kind: 'permission', optionId: 'p1:allow' }, signal)
  assert.equal(calls.respondToPermissionAndWait.mock.calls[0]?.[3], 11)
  await channel.cancel(native, signal)
  assert.deepEqual(calls.cancelAgent.mock.calls, [[native.id]])
  await assert.rejects(provider.mutate(native, { kind: 'archive' }, signal),
    (error: unknown) => error instanceof ProviderFailure && error.code === 'unsupported')
})

test('the plugin registers the provider for as long as its effect lives, with the default sizes and waits', async () => {
  const { runtime, calls, state } = setup()
  assert.deepEqual([name, inject], ['oaAgentDirectoryPaseo', ['oaPaseoRuntime', 'oaProviderRegistry']])
  const registered: AgentProvider[] = []
  const unregister = vi.fn()
  const registry: ProviderRegistry = { register: (provider) => { registered.push(provider); return unregister } }
  const effects: (() => () => void)[] = []
  apply({ oaPaseoRuntime: runtime as never, oaProviderRegistry: registry, effect: (register) => { effects.push(register) } }, {})
  assert.equal(registered.length, 0)
  const dispose = effects[0]!()
  const [provider] = registered
  assert.ok(provider?.channel)
  assert.equal(provider.key, 'paseo')
  state.agents = [agentSnapshot({ pendingPermissions: [{ id: 'p1', provider: 'claude', name: 'Bash', kind: 'tool', detail: { type: 'shell', command: 'ls', cwd: '/w' } }] })]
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
  apply({ oaPaseoRuntime: runtime as never, oaProviderRegistry: registry, effect: (register) => { register() } }, {})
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
  assert.deepEqual([(warnings[1] as Error).message, (warnings[1] as Error).cause], ['Claude Code check failure', 'not an error'])
})
