import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CallSource, InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { PaseoAgent, SessionRecords } from '../src/agent.ts'
import { agentProvider } from '../src/provider.ts'
import { ProviderFailure } from '../src/failure.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, scripted, scriptedKey } from './fake-paseo.ts'

const { signal } = new AbortController()
const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }

function setup(agent: PaseoAgent) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const options = { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }
  const provider = agentProvider(agent, runtime, options, () => {})
  return { ...paseo, provider }
}

test('has the agent read its own records, by its own ids and in the place the Session was made in', async () => {
  const asked: [SessionRecords, string | undefined][] = []
  const { provider, state, calls } = setup({ ...scripted, async *callsOf(session, mark) {
    asked.push([session, mark])
    yield await Promise.resolve({ calls: [], mark: 'next' })
  } })
  const read = async (source: CallSource = { kind: 'session', native }) => {
    const batches = []
    for await (const batch of provider.calls!(source, 'before', signal)) batches.push(batch)
    return batches
  }
  const updatedAt = Date.parse('2026-12-15T00:00:01.000Z')
  state.agents = [agentSnapshot()]
  assert.deepEqual(await read(), [{ calls: [], mark: 'next' }])
  state.agents = [agentSnapshot({
    persistence: { provider: 'scripted', sessionId: 'now' },
    metadata: { 'oa.left.earlier': true, 'oa.supplierId': 'work', 'oa.places': { SOME_DIR: '/kept' } },
  })]
  await read()
  assert.deepEqual(asked, [
    [{ keys: [], places: {}, updatedAt }, 'before'], [{ keys: ['now', 'earlier'], places: { SOME_DIR: '/kept' }, updatedAt }, 'before'],
  ])
  // What an ended segment needs is known already, so the daemon is not asked, which may have no such agent any more.
  calls.fetchAgent.mockClear()
  await read({ kind: 'segment', records: { keys: ['then'], places: { SOME_DIR: '/then' } }, endedAt: 7 })
  assert.deepEqual([asked.at(-1), calls.fetchAgent.mock.calls.length], [[{ keys: ['then'], places: { SOME_DIR: '/then' }, updatedAt: 7 }, 'before'], 0])
  state.agents = []
  await assert.rejects(read(), (error: unknown) => error instanceof ProviderFailure && error.code === 'not-found')
})

test('offers no records of an agent that keeps none', () => {
  assert.ok(!('calls' in setup(scripted).provider))
})
