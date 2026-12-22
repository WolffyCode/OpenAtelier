/** Planning as a switch, for an agent that plans in a mode of its own: the mode the user chose is shown all along. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ConfigChange, CreateInput, OperationId, RequestId } from '@openatelier/agent-contracts/public'
import type { AgentSnapshot } from '../src/client.ts'
import { agentProvider } from '../src/provider.ts'
import { carriesNothing, noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next, providerSnapshot, scripted, scriptedKey } from './fake-paseo.ts'

const { signal } = new AbortController()
const listed = [{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }, { id: 'free', label: 'Free' }, { id: 'plan', label: 'Plan' }]
const plan = { id: 'p1', provider: scripted.provider, name: 'Plan', kind: 'plan' as const, input: { plan: 'do it' } }
const edit = {
  id: 'p1', provider: scripted.provider, name: 'Edit', kind: 'tool' as const, input: { modes: ['fast'] }, detail: { type: 'shell' as const, command: 'ls' },
}

function setup(agent: Partial<AgentSnapshot> = {}) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  paseo.state.entries = [providerSnapshot({ modes: listed })]
  paseo.state.agents = [agentSnapshot({ availableModes: listed, ...agent })]
  const parts = { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }
  // What a request has read stays as it was, as with the real daemon.
  const read = paseo.calls.fetchAgent.getMockImplementation()!
  paseo.calls.fetchAgent.mockImplementation(async agentId => structuredClone(await read(agentId)))
  const provider = agentProvider(scripted, runtime, parts, () => {})
  const native: NativeRef = { provider: scriptedKey, instance: provider.instance, id: brandString<NativeId>('agent-1') }
  const change = async (configId: string, value: ConfigChange['value']) => {
    const options = await provider.channel!.configure!(native, { configId, value }, signal)
    return ['mode', 'plan_mode'].map(id => options.find(option => option.id === id)?.currentValue)
  }
  const approve = async (optionId: string) => {
    await provider.channel!.respond(native, brandString<RequestId>('p1'), { kind: 'permission', optionId }, signal)
  }
  const shown = async () => {
    const frame = await next(provider.sessions(signal)[Symbol.asyncIterator]())
    return frame.kind === 'baseline' ? frame.entries.map(({ modeId }) => modeId) : []
  }
  const daemon = () => {
    const { currentModeId, metadata } = paseo.state.agents[0]!
    return [currentModeId, metadata?.['oa.chosenMode']]
  }
  const waits = async () => {
    const frame = await next(provider.channel!.follow(native, undefined, signal)[Symbol.asyncIterator]())
    return frame.kind === 'baseline' ? frame.page.state.modeWaits : undefined
  }
  return { ...paseo, provider, change, approve, shown, daemon, waits }
}

test('planning keeps the mode chosen in sight, and going back returns to it', async () => {
  const { change, shown, daemon } = setup({ currentModeId: 'fast' })
  assert.deepEqual(await change('plan_mode', true), ['fast', true])
  assert.deepEqual([daemon(), await shown()], [['plan', 'fast'], ['fast']])
  assert.deepEqual(await change('plan_mode', false), ['fast', false])
  assert.deepEqual(daemon(), ['fast', 'fast'])
})

test('another mode chosen while it plans is for afterwards, and the agent goes on planning', async () => {
  const { change, calls, daemon } = setup({ currentModeId: 'plan', metadata: { 'oa.chosenMode': 'fast' } })
  assert.deepEqual(await change('mode', 'default'), ['default', true])
  assert.deepEqual([daemon(), calls.setAgentMode.mock.calls], [['plan', 'default'], []])
  assert.deepEqual(await change('plan_mode', false), ['default', false])
})

test('a plan that ends while another mode is chosen does not keep the earlier one', async () => {
  const { change, calls, state, daemon } = setup({ currentModeId: 'plan', metadata: { 'oa.chosenMode': 'fast' } })
  const save = calls.setAgentMetadata.getMockImplementation()!
  calls.setAgentMetadata.mockImplementationOnce(async (agentId, patch) => {
    await save(agentId, patch)
    state.agents[0]!.currentModeId = 'fast'
  })
  assert.deepEqual(await change('mode', 'default'), ['default', false])
  assert.deepEqual(daemon(), ['default', 'default'])
})

test('a mode is forgotten before another is set, so a failure never leaves a wider one to go back to', async () => {
  const { change, calls, state, daemon, shown } = setup({ metadata: { 'oa.chosenMode': 'free' } })
  calls.setAgentMode.mockRejectedValueOnce(new Error('no'))
  await assert.rejects(change('mode', 'fast'))
  assert.deepEqual(daemon(), ['default', undefined])
  // The agent begins to plan by itself.
  state.agents[0]!.currentModeId = 'plan'
  assert.deepEqual(await shown(), ['default'])
})

test('the agent says itself whether it plans, and without a known choice it goes back to the most cautious mode', async () => {
  for (const metadata of [undefined, { 'oa.chosenMode': 'gone' }, { 'oa.chosenMode': 'plan' }, { 'oa.chosenMode': 7 }]) {
    const { change, shown, daemon } = setup({ currentModeId: 'plan', ...metadata ? { metadata } : {} })
    assert.deepEqual(await shown(), ['default'])
    assert.deepEqual(await change('plan_mode', false), ['default', false])
    assert.equal(daemon()[0], 'default')
  }
})

test('turning it on again, or off while it does not plan, sends nothing', async () => {
  for (const [currentModeId, isOn] of [['plan', true], ['fast', false]] as const) {
    const { change, calls } = setup({ currentModeId })
    await change('plan_mode', isOn)
    assert.equal(calls.setAgentMode.mock.calls.length + calls.setAgentMetadata.mock.calls.length, 0)
  }
})

test('an approved plan goes on in the mode approved, which is the one chosen from then on', async () => {
  const { approve, daemon } = setup({ currentModeId: 'plan', metadata: { 'oa.chosenMode': 'default' }, pendingPermissions: [plan] })
  await approve('p1:mode:fast')
  assert.deepEqual(daemon(), ['fast', 'fast'])
})

test('another request approved with a mode while it plans does not end the planning', async () => {
  const { approve, daemon } = setup({ currentModeId: 'plan', metadata: { 'oa.chosenMode': 'default' }, pendingPermissions: [edit] })
  await approve('p1:mode:fast')
  assert.deepEqual(daemon(), ['plan', 'fast'])
})

test('two changes at once end in the mode the user chose, never in the wider one before it, in either order', async () => {
  const kept = { 'oa.chosenMode': 'free' }
  const cases = [
    // Another mode, and planning turned off.
    { agent: { currentModeId: 'plan', metadata: kept }, act: (s: ReturnType<typeof setup>) => s.change('plan_mode', false), ends: ['default', 'default'] },
    // Another mode, and planning turned on.
    { agent: { currentModeId: 'free', metadata: kept }, act: (s: ReturnType<typeof setup>) => s.change('plan_mode', true), ends: ['plan', 'default'] },
  ]
  for (const { agent, act, ends } of cases) {
    for (const isChoiceFirst of [true, false]) {
      const session = setup(agent)
      const requests = [() => session.change('mode', 'default'), () => act(session)]
      await Promise.all((isChoiceFirst ? requests : requests.toReversed()).map(request => request()))
      assert.deepEqual(session.daemon(), ends)
    }
  }
})

test('a plan approved while planning is turned off is carried out in the mode approved', async () => {
  for (const isApprovedFirst of [true, false]) {
    const session = setup({ currentModeId: 'plan', metadata: { 'oa.chosenMode': 'free' }, pendingPermissions: [plan] })
    // The daemon is slow to go back to the wide mode, which would otherwise come last.
    const set = session.calls.setAgentMode.getMockImplementation()!
    session.calls.setAgentMode.mockImplementation(async (agentId, modeId) => {
      if (modeId === 'free') await new Promise(resolve => setTimeout(resolve, 10))
      await set(agentId, modeId)
    })
    const requests = [() => session.approve('p1:mode:default'), () => session.change('plan_mode', false)]
    await Promise.all((isApprovedFirst ? requests : requests.toReversed()).map(request => request()))
    assert.deepEqual(session.daemon(), ['default', 'default'])
  }
})

test('a turn that had only just been handed over as the mode changed is told of as well', async () => {
  const { change, waits, state, calls } = setup({ currentModeId: 'fast' })
  const set = calls.setAgentMode.getMockImplementation()!
  calls.setAgentMode.mockImplementation(async (agentId, modeId) => {
    await set(agentId, modeId)
    state.agents[0]!.activeTurn = { turnId: 'turn-1', startedAt: null }
    return { message: 'Permission mode applies next turn' }
  })
  await change('mode', 'default')
  assert.deepEqual(await waits(), { turn: 'turn-1', isStricter: true })
})

test('a turn that does not take the mode chosen is told of until it ends, by the mode it began in', async () => {
  const turn = { turnId: 'turn-1', startedAt: null } as NonNullable<AgentSnapshot['activeTurn']>
  const session = setup({ currentModeId: 'fast', status: 'running', activeTurn: turn })
  const { change, waits, state, calls } = session
  const set = calls.setAgentMode.getMockImplementation()!
  await change('mode', 'default')
  // This daemon says nothing, so the turn is in the new mode.
  assert.equal(await waits(), null)
  state.agents[0]!.currentModeId = 'fast'
  calls.setAgentMode.mockImplementation(async (agentId, modeId) => {
    await set(agentId, modeId)
    return { type: 'warning', message: 'Permission mode applies next turn' }
  })
  await change('mode', 'default')
  assert.deepEqual(await waits(), { turn: 'turn-1', isStricter: true })
  await change('mode', 'free')
  assert.deepEqual(await waits(), { turn: 'turn-1', isStricter: false })
  await change('mode', 'fast')
  assert.equal(await waits(), null)
  await change('mode', 'default')
  delete state.agents[0]!.activeTurn
  assert.equal(await waits(), null)
})

test('a request that fails does not hold up the next one for the same agent', async () => {
  const { change, calls, daemon } = setup({ currentModeId: 'free' })
  calls.setAgentMode.mockRejectedValueOnce(new Error('no'))
  const [first, second] = await Promise.allSettled([change('mode', 'fast'), change('mode', 'default')])
  assert.deepEqual([first.status, second.status, daemon()[0]], ['rejected', 'fulfilled', 'default'])
})

test('a new Session can start planning, and the daemon is told by the mode alone', async () => {
  const { provider, calls, state } = setup()
  const create = (id: string, patch: Partial<CreateInput>) => provider.create({
    proposedId: brandString<OaSessionId>(id), resources: carriesNothing,
    input: { operationId: brandString<OperationId>(id), hostId, agentId: scripted.id, cwd: '/work', ...patch },
  }, signal)
  const planned = await create('oa-1', { modeId: 'fast', config: [{ configId: 'plan_mode', value: true }] })
  assert.equal(planned.modeId, 'fast')
  await create('oa-2', { config: [{ configId: 'plan_mode', value: false }] })
  const asked = calls.createAgent.mock.calls.map(([{ modeId, metadata, providerOptions }]) => [modeId, metadata?.['oa.chosenMode'], providerOptions])
  assert.deepEqual(asked, [['plan', 'fast', undefined], ['default', 'default', undefined]])
  // A daemon without the mode does not offer the switch.
  state.entries = [providerSnapshot({ modes: listed.slice(0, 2) })]
  await assert.rejects(create('oa-3', { config: [{ configId: 'plan_mode', value: true }] }))
  assert.equal(calls.createAgent.mock.calls.length, 2)
})
