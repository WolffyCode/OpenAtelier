/** The levels of an agent's modes, and a Session in a mode the daemon does not take for a new one. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeFrame, NativeOrigin } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CreateInput, OperationId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '../src/agent.ts'
import type { AgentSnapshot } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { defaultModeId, modeEntries, planModes } from '../src/modes.ts'
import { agentProvider } from '../src/provider.ts'
import { carriesNothing, noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next, providerSnapshot, scripted } from './fake-paseo.ts'

const { signal } = new AbortController()
/** Its first mode is not listed by the daemon, which only takes it for an agent that is there. */
const careful: PaseoAgent = {
  ...scripted, importsSessions: true,
  modes: [
    { id: 'careful', level: 'ask-always', practice: 'asks-to-leave-read-only', createdIn: 'fast' },
    { id: 'fast', level: 'ask-beyond-workspace', practice: 'works-in-sandbox' },
    { id: 'judged', level: 'reviewed', practice: 'model-reviews' },
    { id: 'root', level: 'never-ask', practice: 'unrestricted' },
  ],
}
const listed = [{ id: 'root', label: 'Root', isUnattended: true }, { id: 'new', label: 'New' }, { id: 'plan', label: 'Plan' }, { id: 'judged', label: 'Judged' }, { id: 'fast', label: 'Fast' }]
const failsWith = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code

function setup() {
  const paseo = fakePaseo()
  const { runtime, leases } = fakeRuntime(paseo.client)
  paseo.state.entries = [providerSnapshot({ modes: listed })]
  const report = vi.fn()
  const provider = agentProvider(careful, runtime, { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }, report)
  const create = (patch: Partial<CreateInput> = {}, origin?: NativeOrigin) => provider.create({
    proposedId: brandString<OaSessionId>('oa-1'), resources: { ...carriesNothing, ...(origin ? { origin } : {}) },
    input: { operationId: brandString<OperationId>('op'), hostId, agentId: careful.id, cwd: '/work', ...patch },
  }, signal)
  return { ...paseo, provider, leases, report, create }
}

const claims = (frame: NativeFrame) => (frame.kind === 'baseline' ? frame.entries.map(({ claimedId, modeId }) => [claimedId, modeId]) : [])

test('modes come in the order of their levels, one the daemon does not list among them, and unknown ones last as unattended', () => {
  const entries = modeEntries(careful, listed)
  assert.deepEqual(entries.map(({ id, standing, unattended }) => [id, standing?.level, unattended]), [
    ['careful', 'ask-always', false], ['fast', 'ask-beyond-workspace', false], ['judged', 'reviewed', true], ['root', 'never-ask', true],
    ['new', undefined, true],
  ])
  // Without the mode it is created in, and while the daemon lists nothing, it cannot be had.
  assert.deepEqual(modeEntries(careful, [{ id: 'root', label: 'Root' }]).map(({ id }) => id), ['root'])
  assert.deepEqual(modeEntries(careful, []), [])
  assert.deepEqual(planModes(careful), ['careful', 'fast'])
})

test('a new Session starts in the mode that asks for nothing unless the user chose one, and in the most cautious without such a mode', async () => {
  const { create, calls } = setup()
  assert.equal((await create()).modeId, 'root')
  assert.deepEqual([calls.createAgent.mock.calls[0]![0].modeId, calls.setAgentMode.mock.calls], ['root', []])
  const [first, ...others] = careful.modes
  assert.equal(defaultModeId({ ...careful, modes: [first, ...others.filter(({ id }) => id !== 'root')] }), 'careful')
})

test('a Session is created in the mode the daemon takes and offered only once it is in its own', async () => {
  const { create, calls, state } = setup()
  const seen: unknown[] = []
  calls.setAgentMode.mockImplementationOnce(async (agentId, modeId) => {
    const agent = state.agents.find(({ id }) => id === agentId)!
    seen.push([agent.currentModeId, agent.metadata?.['oa.startingMode']])
    agent.currentModeId = modeId
  })
  const session = await create({ modeId: 'careful' })
  assert.deepEqual(seen, [['fast', 'careful']])
  assert.deepEqual([session.claimedId, session.modeId, state.agents[0]!.metadata?.['oa.startingMode']], ['oa-1', 'careful', undefined])
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
})

test('a mode the daemon takes for a new Session is not set twice', async () => {
  const { create, calls } = setup()
  assert.equal((await create({ modeId: 'judged' })).modeId, 'judged')
  assert.deepEqual([calls.createAgent.mock.calls[0]![0].modeId, calls.setAgentMode.mock.calls], ['judged', []])
})

test('one that does not get into its mode is removed and the creation fails', async () => {
  const { create, calls, state } = setup()
  calls.setAgentMode.mockRejectedValueOnce(new Error('Invalid mode'))
  await assert.rejects(create({ modeId: 'careful' }), failsWith('unsupported'))
  // The daemon says it did, and it is still in another mode.
  calls.setAgentMode.mockImplementationOnce(async () => {})
  state.creations.clear()
  await assert.rejects(create({ modeId: 'careful' }), failsWith('unsupported'))
  assert.deepEqual([state.agents, calls.deleteAgent.mock.calls.length], [[], 2])
})

test('one that can neither be set nor removed is not offered, and set with the next connection', async () => {
  const { create, calls, state, provider, leases } = setup()
  const gone = new Error('socket closed')
  calls.setAgentMode.mockRejectedValueOnce(gone)
  calls.deleteAgent.mockRejectedValueOnce(gone)
  await assert.rejects(create({ modeId: 'careful' }), failsWith('unknown-result'))
  leases.at(-1)!.lost.abort()
  calls.setAgentMode.mockClear()
  const stream = provider.sessions(signal)[Symbol.asyncIterator]()
  assert.deepEqual(claims(await next(stream)), [[undefined, 'fast']])
  await vi.waitFor(() => { assert.equal(state.agents[0]!.metadata?.['oa.startingMode'], undefined) })
  assert.deepEqual([calls.setAgentMode.mock.calls, state.agents[0]!.currentModeId], [[['agent-1', 'careful']], 'careful'])
})

test('one left over is set to its mode once, also when its reader leaves meanwhile', async () => {
  const { calls, state, provider } = setup()
  state.agents = [agentSnapshot({ currentModeId: 'fast', metadata: { 'oa.sessionId': 'oa-1', 'oa.startingMode': 'careful' } })]
  const answered = Promise.withResolvers<undefined>()
  calls.setAgentMode.mockImplementation(async (_agentId, modeId) => {
    await answered.promise
    state.agents[0]!.currentModeId = modeId
  })
  for (const reader of [new AbortController(), new AbortController()]) {
    await next(provider.sessions(reader.signal)[Symbol.asyncIterator]())
    await vi.waitFor(() => { assert.equal(calls.setAgentMode.mock.calls.length, 1) })
    reader.abort()
  }
  answered.resolve(undefined)
  await vi.waitFor(() => { assert.equal(state.agents[0]!.metadata?.['oa.startingMode'], undefined) })
  assert.equal(calls.setAgentMode.mock.calls.length, 1)
})

test('one whose creation finished meanwhile keeps the mode the user chose since', async () => {
  const { calls, state, provider } = setup()
  const listed = agentSnapshot({ currentModeId: 'fast', metadata: { 'oa.sessionId': 'oa-1', 'oa.startingMode': 'careful' } })
  state.agents = [listed]
  // Between the list and the step that finishes it, the Session was finished and set to another mode.
  calls.fetchAgent.mockResolvedValue({ agent: { ...listed, currentModeId: 'judged', metadata: { 'oa.sessionId': 'oa-1' } } })
  await next(provider.sessions(signal)[Symbol.asyncIterator]())
  await vi.waitFor(() => { assert.equal(calls.fetchAgent.mock.calls.length, 1) })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(calls.setAgentMode.mock.calls.length, 0)
})

test('one left over whose mode still cannot be set stays unoffered', async () => {
  const { calls, state, provider, report } = setup()
  const metadata: AgentSnapshot['metadata'] = { 'oa.sessionId': 'oa-1', 'oa.startingMode': 'careful' }
  state.agents = [agentSnapshot({ currentModeId: 'fast', metadata })]
  calls.setAgentMode.mockRejectedValue(new Error('no'))
  assert.deepEqual(claims(await next(provider.sessions(signal)[Symbol.asyncIterator]())), [[undefined, 'fast']])
  await vi.waitFor(() => { assert.equal(report.mock.calls.length, 1) })
  assert.deepEqual(claims(await next(provider.sessions(signal)[Symbol.asyncIterator]())), [[undefined, 'fast']])
})

test('a Session made in a terminal is taken over by the same last step, and only the daemon\'s record of it goes when that fails', async () => {
  const { create, calls, state } = setup()
  calls.setAgentMode.mockRejectedValueOnce(new Error('no'))
  await assert.rejects(create({}, { kind: 'import', key: 's1' }), (error: unknown) => failsWith('unsupported')(error) && (error as ProviderFailure).reason === 'no')
  assert.deepEqual([state.agents, calls.deleteAgent.mock.calls], [[], [['imported-s1']]])
  const taken = await create({}, { kind: 'import', key: 's1' })
  assert.deepEqual([taken.claimedId, taken.modeId, calls.importAgent.mock.calls.length], ['oa-1', 'careful', 2])
})
