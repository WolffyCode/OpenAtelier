/** An agent that goes on by itself in the mode it was told last: when it may start, and that it pauses before a change. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConfigChange, MessageId, OperationId, SendInput } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '../src/agent.ts'
import type { AgentSnapshot, TimelineEntry } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { goalCommand } from '../src/goals.ts'
import { agentProvider } from '../src/provider.ts'
import { TimelineRows } from '../src/rows.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, next, providerSnapshot, scripted, scriptedKey } from './fake-paseo.ts'

const { signal } = new AbortController()
const { planningModeId: _plans, ...without } = scripted
const driven: PaseoAgent = {
  ...without, switchCategories: { think: 'planning' },
  goals: { command: 'goal', pause: 'pause', quiet: ['', 'pause', 'clear'], paused: 'Goal paused.', none: /no goal exists/u },
}
const modes = [{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }]
const failsWith = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code

/** A daemon that answers the goal command as Paseo does for Codex, beside its turns. */
function setup(agent: Partial<AgentSnapshot> = {}, pauses = 'Goal paused.') {
  const paseo = fakePaseo()
  const { runtime, leases } = fakeRuntime(paseo.client)
  const { calls, state } = paseo
  state.entries = [providerSnapshot({ modes })]
  const controls = [{ type: 'toggle' as const, key: 'think', label: 'Think' }]
  state.agents = [agentSnapshot({ availableModes: modes, currentModeId: 'fast', controls, ...agent })]
  const entries: TimelineEntry[] = []
  const add = (item: TimelineEntry['item'], turnId?: string, at = Date.now() + 1) => {
    const seq = entries.length + 1
    entries.push({ item, ...turnId === undefined ? {} : { turnId }, timestamp: new Date(at).toISOString(), seqStart: seq, seqEnd: seq })
    state.pages.set('agent-1', { epoch: 'epoch-1', entries, endSeq: seq, hasOlder: false })
  }
  const said = (text: string, turnId?: string, at?: number) => { add({ type: 'assistant_message', text }, turnId, at) }
  const asked = (text: string, turnId?: string, at?: number) => { add({ type: 'user_message', text, messageId: text }, turnId, at) }
  const events: string[] = []
  calls.sendAgentMessage.mockImplementation(async (_agentId, text, { messageId }) => {
    events.push(text)
    add({ type: 'user_message', text, messageId })
    if (text === '/goal pause') said(pauses)
    return {}
  })
  const set = calls.setAgentMode.getMockImplementation()!
  calls.setAgentMode.mockImplementation(async (agentId, modeId) => {
    events.push(`mode ${modeId}`)
    await set(agentId, modeId)
  })
  const provider = agentProvider(driven, runtime, { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }, () => {})
  const native: NativeRef = { provider: scriptedKey, instance: provider.instance, id: brandString<NativeId>('agent-1') }
  let sent = 0
  const send = (text: string, how: Partial<SendInput> = {}) => provider.channel!.send(native, {
    operationId: brandString<OperationId>(`op-${String(++sent)}`), prompt: [{ type: 'text', text }], ...how,
  }, brandString<MessageId>(`message-${String(sent)}`), signal)
  const change = (configId: string, value: ConfigChange['value']) => provider.channel!.configure!(native, { configId, value }, signal)
  const kept = (key: string) => state.agents[0]!.metadata?.[key]
  return { ...paseo, provider, leases, send, change, said, asked, events, kept }
}

test('a goal command is told as the daemon reads it', () => {
  const read = [
    '/goal write it', '  /goal\twrite it ', '/goal resume', '<paseo-message id="1">\n/goal write it</paseo-message>', '/goal PAUSE', '/goal clear', '/goal',
    '/goals write it', 'see /goal write it', '/Goal write it', '/compact',
  ].map(text => goalCommand(driven, text))
  assert.deepEqual(read, ['starts', 'starts', 'starts', 'starts', 'ends', 'ends', 'ends', undefined, undefined, undefined, undefined])
  assert.equal(goalCommand(scripted, '/goal write it'), undefined)
})

test('a goal starts only once an ordinary turn has told the agent the mode it is in now', async () => {
  const { send, change, said, asked, events } = setup()
  for (const text of ['/goal write it', '/goal resume']) await assert.rejects(send(text), failsWith('message-first'))
  // Its own turns, one that joined them and one that failed before the agent said anything tell it nothing.
  said('at work', 'autonomous-1')
  asked('look at this too', 'autonomous-1')
  asked('hello', 'turn-1')
  await assert.rejects(send('/goal write it'), failsWith('message-first'))
  said('hello', 'turn-1')
  await send('/goal write it')
  assert.deepEqual(events, ['/goal write it'])
  await change('mode', 'default')
  await assert.rejects(send('/goal resume'), failsWith('message-first'))
  asked('go on', 'turn-2')
  said('going on', 'turn-2')
  await send('/goal resume')
  // Pausing and ending one need nothing.
  await change('mode', 'fast')
  await send('/goal clear')
})

test('a running goal is paused before the mode or the switch to plan first changes, and the user is told until going on', async () => {
  for (const [configId, value] of [['mode', 'default'], ['think', true]] as const) {
    const { send, change, said, asked, events, kept, calls } = setup()
    asked('hello', 'turn-1')
    said('hello', 'turn-1')
    await send('/goal write it')
    assert.equal(kept('oa.goal'), true)
    await change(configId, value)
    assert.deepEqual(events.slice(0, 2), ['/goal write it', '/goal pause'])
    assert.ok(calls.sendAgentMessage.mock.invocationCallOrder[1]! < (configId === 'mode' ? calls.setAgentMode : calls.setAgentOptions).mock.invocationCallOrder[0]!)
    assert.deepEqual([kept('oa.goal'), typeof kept('oa.goalPausedAt')], [undefined, 'number'])
    // Paused once, not again.
    await change(configId, configId === 'mode' ? 'fast' : false)
    assert.equal(events.filter(event => event === '/goal pause').length, 1)
    await send('go on')
    assert.equal(kept('oa.goalPausedAt'), undefined)
  }
})

test('one the agent set itself is found by its turns, and one that does not pause keeps the mode', async () => {
  const own = setup()
  own.said('at work', 'autonomous-1')
  await own.change('mode', 'default')
  assert.deepEqual(own.events, ['/goal pause', 'mode default'])

  const stubborn = setup({ metadata: { 'oa.goal': true } }, 'Failed to update goal: the agent is gone')
  await assert.rejects(stubborn.change('mode', 'default'), failsWith('goal-running'))
  assert.deepEqual([stubborn.events, stubborn.state.agents[0]!.currentModeId], [['/goal pause'], 'fast'])

  const ended = setup({ metadata: { 'oa.goal': true } }, 'Failed to update goal: cannot update goal for thread t: no goal exists')
  await ended.change('mode', 'default')
  assert.deepEqual([ended.events, ended.kept('oa.goal'), ended.kept('oa.goalPausedAt')], [['/goal pause', 'mode default'], undefined, undefined])

  const none = setup()
  none.asked('hello', 'turn-1')
  none.said('hello', 'turn-1')
  await none.change('mode', 'default')
  assert.deepEqual(none.events, ['mode default'])
})

test('a process that started since was told nothing: anew for a sign-in, with the daemon, or after it was gone', async () => {
  const hour = 3_600_000
  const refused = setup()
  refused.asked('hello', 'turn-1', Date.now() - hour)
  refused.said('hello', 'turn-1', Date.now() - hour)
  refused.asked('more', 'turn-2', Date.now() - hour)
  refused.said('[System Error] No.\n\ncode: refused', undefined, Date.now() - hour)
  refused.state.agents = [{ ...refused.state.agents[0]!, status: 'error', lastError: 'No.' }]
  await assert.rejects(refused.send('/goal write it'), failsWith('message-first'))
  assert.equal(refused.calls.refreshAgent.mock.calls.length, 1)
  assert.deepEqual(refused.events, [])
  assert.equal(typeof refused.kept('oa.modeSetAt'), 'number')

  const { provider, send, said, asked, state, observers } = setup()
  const reading = new AbortController()
  const sessions = provider.sessions(reading.signal)[Symbol.asyncIterator]()
  assert.equal((await next(sessions)).kind, 'baseline')
  const turn = (id: string) => {
    asked(id, id)
    said(id, id)
  }
  turn('turn-1')
  await send('/goal write it')
  // The daemon says that the agent was put away in the meantime.
  const showGone = async (at: number) => {
    const agent = { ...state.agents[0]!, status: 'closed' as const, updatedAt: new Date(at).toISOString() }
    for (const observer of observers) {
      observer.update({ type: 'agent_update', payload: { kind: 'upsert', agent } } as never)
    }
    await next(sessions)
  }
  await showGone(Date.now() + hour)
  await assert.rejects(send('/goal resume'), failsWith('message-first'))
  asked('back', 'turn-2', Date.now() + 2 * hour)
  said('back', 'turn-2', Date.now() + 2 * hour)
  // Still gone, it changes once more as the message is on its way to it.
  await showGone(Date.now() + 3 * hour)
  await send('/goal resume')
  reading.abort()

  const again = setup()
  again.asked('hello', 'turn-1', Date.now() - hour)
  again.said('hello', 'turn-1', Date.now() - hour)
  // Read only now, the list of Sessions says nothing of when the daemon started.
  await next(again.provider.sessions(AbortSignal.timeout(5_000))[Symbol.asyncIterator]())
  await again.send('/goal write it')
  again.leases.at(-1)!.lost.abort()
  await assert.rejects(again.send('/goal resume'), failsWith('message-first'))
})

test('while any turn runs the goal it may have set is paused before the mode changes, whatever the turn says meanwhile', async () => {
  const activeTurn = { turnId: 'turn-1', startedAt: null } as NonNullable<AgentSnapshot['activeTurn']>
  const none = 'Failed to update goal: cannot update goal for thread t: no goal exists'
  for (const [answer, pausedAt] of [['Goal paused.', 'number'], [none, 'undefined']] as const) {
    const { change, said, asked, events, kept, calls } = setup({ status: 'running', activeTurn }, answer)
    asked('set yourself a goal', 'turn-1')
    const send = calls.sendAgentMessage.getMockImplementation()!
    calls.sendAgentMessage.mockImplementation(async (agentId, text, options) => {
      const sent = send(agentId, text, options)
      said('still at it', 'turn-1')
      return sent
    })
    await change('mode', 'default')
    assert.deepEqual([events, typeof kept('oa.goalPausedAt')], [['/goal pause', 'mode default'], pausedAt])
  }
})

test('the conversation holds no pause the user did not type nor its answer, and the reply it came into stays whole', () => {
  const at = '2026-12-22T00:00:00.000Z'
  const user = (text: string, messageId: string): TimelineEntry['item'] => ({ type: 'user_message', text, messageId })
  const reply = (text: string, messageId?: string): TimelineEntry['item'] => (
    { type: 'assistant_message', text, ...messageId === undefined ? {} : { messageId } }
  )
  const events = (pauseId: string): [TimelineEntry['item'], string?][] => [
    [user('hello', 'message-1'), 'turn-1'], [reply('at ', 'reply-1'), 'turn-1'], [user('/goal pause', pauseId)], [reply('wo', 'reply-1'), 'turn-1'],
    [reply('Goal paused.')], [reply('rk', 'reply-1'), 'turn-1'], [reply('Said without a turn')],
  ]
  const textsOf = (rows: TimelineRows) => rows.held().map(({ item }) => ('text' in item ? item.text : item.type))
  /** As the daemon pages it, and as it arrives. */
  const read = (pauseId: string) => {
    const entries = events(pauseId).map(([item, turnId], index): TimelineEntry => (
      { item, ...turnId === undefined ? {} : { turnId }, timestamp: at, seqStart: index + 1, seqEnd: index + 1 }
    ))
    const live = new TimelineRows('epoch-1', [], 0)
    events(pauseId).forEach(([item, turnId], index) => {
      if (!live.passOver(index + 1, item, turnId)) live.fold(index + 1, item, turnId, Date.parse(at))
    })
    return [textsOf(new TimelineRows('epoch-1', entries, entries.length)), textsOf(live)]
  }
  const whole = ['hello', 'at work', 'Said without a turn']
  assert.deepEqual(read('oa-goal-pause-1'), [whole, whole])
  // What the user typed is shown with its answer.
  assert.ok(read('message-2').every(texts => texts.includes('/goal pause')))
})

test('a goal command never waits in the queue, where the mode could change before it', async () => {
  const { send, said, asked, calls } = setup()
  asked('hello', 'turn-1')
  said('hello', 'turn-1')
  await send('/goal write it', { whenBusy: 'queue' })
  assert.equal(calls.sendAgentMessage.mock.calls[0]![2].activeTurnBehavior, 'steer')
})
