/** Provider ordering, creation and recovery of an imported session. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeFrame, NativeOrigin } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { CreateInput, OperationId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '../src/agent.ts'
import type { AgentSnapshot } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { defaultModeId, modeEntries } from '../src/modes.ts'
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

test('listed modes retain their order without synthesizing the absent mode', () => {
  const entries = modeEntries(careful, listed)
  assert.deepEqual(entries.map(({ id, standing, unattended }) => [id, standing?.level, unattended]), [
    ['root', 'never-ask', true], ['new', undefined, true], ['judged', 'reviewed', true], ['fast', 'ask-beyond-workspace', false],
  ])
  assert.deepEqual(modeEntries(careful, [{ id: 'root', label: 'Root' }]).map(({ id }) => id), ['root'])
  assert.deepEqual(modeEntries(careful, []), [])
})

test('a new Session starts in the mode that asks for nothing unless the user chose one, and in the most cautious without such a mode', async () => {
  const { create, calls } = setup()
  assert.equal((await create()).modeId, 'root')
  assert.deepEqual([calls.createAgent.mock.calls[0]![0].modeId, calls.setAgentMode.mock.calls], ['root', []])
  const [first, ...others] = careful.modes
  assert.equal(defaultModeId({ ...careful, modes: [first, ...others.filter(({ id }) => id !== 'root')] }), 'careful')
})

test('a missing mode is rejected before any launch, even when its former startup mode exists', async () => {
  const { create, calls } = setup()
  await assert.rejects(create({ modeId: 'careful' }), failsWith('invalid'))
  assert.equal(calls.createAgent.mock.calls.length, 0)
  assert.equal(calls.setAgentMode.mock.calls.length, 0)
})
test('a mode the daemon takes for a new Session is not set twice', async () => {
  const { create, calls } = setup()
  assert.equal((await create({ modeId: 'judged' })).modeId, 'judged')
  assert.deepEqual([calls.createAgent.mock.calls[0]![0].modeId, calls.setAgentMode.mock.calls], ['judged', []])
})

test('a listed mode goes to creation unchanged even when a different startup mode was configured', async () => {
  const { create, calls, state } = setup()
  state.entries = [providerSnapshot({ modes: [...listed, { id: 'careful', label: 'Careful' }] })]
  await create({ modeId: 'careful' })
  assert.equal(calls.createAgent.mock.calls[0]![0].modeId, 'careful')
  assert.equal(calls.setAgentMode.mock.calls.length, 0)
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
