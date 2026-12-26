/** An agent that goes on by itself in the mode it was told last: when it may start, and that it pauses before a change. */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Delivery, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConfigChange, MessageId, OperationId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '../src/agent.ts'
import type { AgentSnapshot, TimelineEntry } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { goalCommand, goalNoted, goalShown } from '../src/goals.ts'
import { agentProvider } from '../src/provider.ts'
import { newestFailure, publicRows, TimelineRows } from '../src/rows.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, next, providerSnapshot, scripted, scriptedKey } from './fake-paseo.ts'

const { signal } = new AbortController()
const { planningModeId: _plans, ...without } = scripted
const driven: PaseoAgent = {
  ...without, switchCategories: { think: 'planning' },
  goals: { command: 'goal', clear: ['clear'], pauses: { paused: 'Goal paused.', none: /no goal exists/u } },
}
const modes = [{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }]
const failsWith = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code

// What comes first is told by the time, and a run is fast enough to do several things in one millisecond.
beforeEach(() => {
  let time = Date.parse('2026-12-22T00:00:00.000Z')
  vi.spyOn(Date, 'now').mockImplementation(() => ++time)
})
afterEach(() => { vi.restoreAllMocks() })

/** A daemon that answers the goal command as Paseo does for Codex, beside its turns. */
function setup(agent: Partial<AgentSnapshot> = {}, pauses = 'Goal paused.', served = driven) {
  const paseo = fakePaseo()
  const { runtime, leases } = fakeRuntime(paseo.client)
  const { calls, state } = paseo
  state.entries = [providerSnapshot({ modes })]
  const controls = [{ type: 'toggle' as const, key: 'think', label: 'Think' }]
  state.agents = [agentSnapshot({ availableModes: modes, currentModeId: 'fast', controls, ...agent })]
  const entries: TimelineEntry[] = []
  const add = (item: TimelineEntry['item'], turnId?: string, at = Date.now()) => {
    const seq = entries.length + 1
    entries.push({ item, ...turnId === undefined ? {} : { turnId }, timestamp: new Date(at).toISOString(), seqStart: seq, seqEnd: seq })
    state.pages.set('agent-1', { epoch: 'epoch-1', entries, endSeq: seq, hasOlder: false })
  }
  const said = (text: string, turnId?: string, at?: number) => { add({ type: 'assistant_message', text }, turnId, at) }
  const asked = (text: string, turnId?: string, at?: number) => { add({ type: 'user_message', text, messageId: text }, turnId, at) }
  /** The commands and modes the daemon was given. */
  const events: string[] = []
  /** The turn an ordinary message starts or joins, and when the daemon records it. */
  let turn: { id?: string; at?: number } = {}
  calls.sendAgentMessage.mockImplementation(async (_agentId, text, { messageId }) => {
    const isCommand = text.startsWith('/goal')
    if (isCommand) events.push(text)
    add({ type: 'user_message', text, messageId }, isCommand ? undefined : turn.id, turn.at)
    if (text === '/goal pause') said(pauses)
    return {}
  })
  const set = calls.setAgentMode.getMockImplementation()!
  calls.setAgentMode.mockImplementation(async (agentId, modeId) => {
    events.push(`mode ${modeId}`)
    await set(agentId, modeId)
  })
  const provider = agentProvider(served, runtime, { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }, () => {})
  const native: NativeRef = { provider: scriptedKey, instance: provider.instance, id: brandString<NativeId>('agent-1') }
  let sent = 0
  const send = (text: string, how: Partial<Delivery> = {}) => provider.channel!.send(native, {
    operationId: brandString<OperationId>(`op-${String(++sent)}`), prompt: [{ type: 'text', text }], ...how,
  }, brandString<MessageId>(`message-${String(sent)}`), signal)
  const ask = async (text: string, id: string, at?: number) => {
    turn = { id, ...at === undefined ? {} : { at } }
    await send(text)
    turn = {}
  }
  const change = (configId: string, value: ConfigChange['value']) => provider.channel!.configure!(native, { configId, value }, signal)
  const kept = (key: string) => state.agents[0]!.metadata?.[key]
  return { ...paseo, provider, leases, send, ask, change, add, said, asked, events, kept }
}

test('a goal command is told as the daemon reads it', () => {
  const read = [
    '/goal write it', '  /goal\twrite it ', '/goal resume', '<paseo-message id="1">\n/goal write it</paseo-message>', '/goal PAUSE', '/goal clear', '/goal',
    '/goals write it', 'see /goal write it', '/Goal write it', '/compact',
  ].map(text => goalCommand(driven, text))
  const set = { kind: 'set', text: 'write it' }
  const kinds = ['resume', 'pause', 'clear', 'show'].map(kind => ({ kind }))
  assert.deepEqual(read, [set, set, kinds[0], set, ...kinds.slice(1), undefined, undefined, undefined, undefined])
  // Without a pause of its own the words are a goal like any other, and all of its words for the end are taken.
  const plain: PaseoAgent = { ...scripted, goals: { command: 'goal', clear: ['clear', 'off'] } }
  assert.deepEqual(['/goal pause', '/goal OFF'].map(text => goalCommand(plain, text)), [{ kind: 'set', text: 'pause' }, { kind: 'clear' }])
  assert.equal(goalCommand(scripted, '/goal write it'), undefined)
})

test('the goal is kept as it was set, with the time it was worked on, until it is ended', () => {
  const now = vi.spyOn(Date, 'now')
  const plain: PaseoAgent = { ...scripted, goals: { command: 'goal', clear: ['clear'] } }
  let metadata: NonNullable<AgentSnapshot['metadata']> = {}
  const say = (text: string, at: number, agent = driven) => {
    now.mockReturnValue(at)
    metadata = { ...metadata, ...goalNoted(goalCommand(agent, text), metadata) }
    return goalShown(agent, metadata)
  }
  const goal = { command: 'goal', text: 'write it', canPause: true }
  assert.deepEqual(say('/goal write it', 100), { ...goal, phase: 'active', usedMs: 0, since: 100 })
  assert.deepEqual(say('/goal', 150), { ...goal, phase: 'active', usedMs: 0, since: 100 })
  assert.deepEqual(say('go on', 150), { ...goal, phase: 'active', usedMs: 0, since: 100 })
  assert.deepEqual(say('/goal pause', 300), { ...goal, phase: 'paused', usedMs: 200 })
  assert.deepEqual(say('/goal resume', 500), { ...goal, phase: 'active', usedMs: 200, since: 500 })
  assert.deepEqual(say('/goal test it', 600), { ...goal, text: 'test it', phase: 'active', usedMs: 0, since: 600 })
  assert.equal(say('/goal clear', 700), null)
  // One the agent set itself is resumed, but nobody here knows what it is.
  assert.equal(say('/goal resume', 800), null)
  assert.deepEqual(say('/goal write it', 900, plain), { ...goal, canPause: false, phase: 'active', usedMs: 0, since: 900 })
  assert.equal(goalShown(scripted, metadata), null)
})

test('an agent that takes the goal as a message of its own gets it like any other', async () => {
  const { provider, send, calls, state } = setup({}, 'Goal paused.', { ...scripted, goals: { command: 'goal', clear: ['clear'] } })
  assert.ok(provider)
  await send('/goal write it', { whenBusy: 'interrupt' })
  assert.equal(calls.sendAgentMessage.mock.lastCall![2].activeTurnBehavior, 'interrupt')
  assert.equal((state.agents[0]!.metadata?.['oa.goal'] as { text?: string }).text, 'write it')
})

test('a goal starts only once an ordinary turn has told the agent the mode it is in now', async () => {
  const { send, ask, change, said, events } = setup()
  for (const text of ['/goal write it', '/goal resume']) await assert.rejects(send(text), failsWith('message-first'))
  // Its own turns, one that joined them and one that failed before the agent said anything tell it nothing.
  said('at work', 'autonomous-1')
  await ask('look at this too', 'autonomous-1')
  await ask('hello', 'turn-1')
  await assert.rejects(send('/goal write it'), failsWith('message-first'))
  said('hello', 'turn-1')
  await send('/goal write it')
  assert.deepEqual(events, ['/goal write it'])
  await change('mode', 'default')
  await assert.rejects(send('/goal resume'), failsWith('message-first'))
  await ask('go on', 'turn-2')
  said('going on', 'turn-2')
  await send('/goal resume')
  // Pausing and ending one need nothing.
  await change('mode', 'fast')
  await send('/goal clear')
})

test('a turn that was starting as the mode changed has not told it, although the daemon records its message later', async () => {
  const { send, ask, change, add, said, calls } = setup()
  const record = calls.sendAgentMessage.getMockImplementation()!
  // The daemon has read the mode for the turn and waits for the agent to take it.
  calls.sendAgentMessage.mockImplementationOnce(async () => ({}))
  await send('hello')
  const { messageId } = calls.sendAgentMessage.mock.lastCall![2]
  await change('mode', 'default')
  add({ type: 'user_message', text: 'hello', messageId }, 'turn-1')
  said('hello', 'turn-1')
  await assert.rejects(send('/goal write it'), failsWith('message-first'))
  calls.sendAgentMessage.mockImplementation(record)
  await ask('go on', 'turn-2')
  said('going on', 'turn-2')
  await send('/goal write it')
})

test('a running goal is paused before the mode or the switch to plan first changes, and the user is told until going on', async () => {
  for (const [configId, value] of [['mode', 'default'], ['think', true]] as const) {
    const { send, ask, change, said, events, kept, calls } = setup()
    await ask('hello', 'turn-1')
    said('hello', 'turn-1')
    await send('/goal write it')
    assert.equal(goalShown(driven, { 'oa.goal': kept('oa.goal')! })?.phase, 'active')
    await change(configId, value)
    assert.deepEqual(events.slice(0, 2), ['/goal write it', '/goal pause'])
    assert.ok(calls.sendAgentMessage.mock.invocationCallOrder[1]! < (configId === 'mode' ? calls.setAgentMode : calls.setAgentOptions).mock.invocationCallOrder[0]!)
    assert.deepEqual([goalShown(driven, { 'oa.goal': kept('oa.goal')! })?.phase, typeof kept('oa.goalPausedAt')], ['paused', 'number'])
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

  const stubborn = setup({ metadata: { 'oa.goal': { text: 'write it', usedMs: 0, since: 1 } } }, 'Failed to update goal: the agent is gone')
  await assert.rejects(stubborn.change('mode', 'default'), failsWith('goal-running'))
  assert.deepEqual([stubborn.events, stubborn.state.agents[0]!.currentModeId], [['/goal pause'], 'fast'])

  const ended = setup({ metadata: { 'oa.goal': { text: 'write it', usedMs: 0, since: 1 } } }, 'Failed to update goal: cannot update goal for thread t: no goal exists')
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
  await refused.ask('hello', 'turn-1')
  refused.said('hello', 'turn-1')
  await refused.ask('more', 'turn-2')
  refused.said('[System Error] No.\n\ncode: refused')
  refused.state.agents = [{ ...refused.state.agents[0]!, status: 'error', lastError: 'No.' }]
  await assert.rejects(refused.send('/goal write it'), failsWith('message-first'))
  assert.equal(refused.calls.refreshAgent.mock.calls.length, 1)
  assert.deepEqual(refused.events, [])
  assert.equal(typeof refused.kept('oa.modeSetAt'), 'number')

  const { provider, send, ask, said, state, observers } = setup()
  const reading = new AbortController()
  const sessions = provider.sessions(reading.signal)[Symbol.asyncIterator]()
  assert.equal((await next(sessions)).kind, 'baseline')
  await ask('hello', 'turn-1')
  said('hello', 'turn-1')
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
  await ask('back', 'turn-2', Date.now() + 2 * hour)
  said('back', 'turn-2', Date.now() + 2 * hour)
  // Still gone, it changes once more as the message is on its way to it.
  await showGone(Date.now() + 3 * hour)
  await send('/goal resume')
  reading.abort()

  const again = setup()
  await again.ask('hello', 'turn-1')
  again.said('hello', 'turn-1')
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

type Event = readonly [item: TimelineEntry['item'], turnId?: string]
const typed = (text: string, messageId: string): TimelineEntry['item'] => ({ type: 'user_message', text, messageId })
const words = (text: string, messageId?: string): TimelineEntry['item'] => (
  { type: 'assistant_message', text, ...messageId === undefined ? {} : { messageId } }
)
const pause: Event = [typed('/goal pause', 'oa-goal-pause-1')]
/** As Paseo 0.22.4 ends what it answers to a command. */
const noGoal: Event = [words('Failed to update goal: cannot update goal for thread t: no goal exists\n\n')]
const failure: Event = [words('[System Error] No quota.\n\ncode: used-up')]

/** The rows as the daemon pages them, which joins replies that follow each other in one turn, or both without one (timeline-projection). */
function paged(events: readonly Event[]): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  for (const [index, [item, turnId]] of events.entries()) {
    const seq = index + 1
    const previous = entries.at(-1)
    const before = previous?.item
    if (previous && before?.type === 'assistant_message' && item.type === 'assistant_message' && previous.turnId === turnId
      && (item.messageId === undefined || item.messageId === before.messageId)) {
      entries[entries.length - 1] = { ...previous, seqEnd: seq, item: { ...before, text: `${before.text}${item.text}` } }
    } else {
      entries.push({ item, ...turnId === undefined ? {} : { turnId }, timestamp: '2026-12-22T00:00:00.000Z', seqStart: seq, seqEnd: seq })
    }
  }
  return entries
}

/** What the conversation shows, as it arrives and as it is read later. */
function shown(events: readonly Event[]): { live: string[]; reopened: string[] } {
  const live = new TimelineRows('epoch-1', [], 0)
  events.forEach(([item, turnId], index) => {
    if (!live.passOver(index + 1, item, turnId)) live.fold(index + 1, item, turnId, 0)
  })
  const textsOf = (rows: TimelineRows) => publicRows(driven, rows).map(({ item }) => {
    if (item.kind === 'error') return `failed: ${item.code}`
    return item.kind === 'update' && 'content' in item.update && item.update.content?.type === 'text' ? item.update.content.text : item.kind
  })
  return { live: textsOf(live), reopened: textsOf(new TimelineRows('epoch-1', paged(events), events.length)) }
}

test('the conversation shows no pause the user did not type nor its answer, and the reply it came into stays whole', () => {
  const said = (command: Event): Event[] => [
    [typed('hello', 'message-1'), 'turn-1'], [words('at ', 'reply-1'), 'turn-1'], command, [words('wo', 'reply-1'), 'turn-1'],
    [words('Goal paused.\n\n')], [words('rk', 'reply-1'), 'turn-1'],
  ]
  const whole = ['hello', 'at work']
  assert.deepEqual(shown(said(pause)), { live: whole, reopened: whole })
  // What the user typed is shown with its answer.
  const { live, reopened } = shown(said([typed('/goal pause', 'message-2')]))
  assert.ok([live, reopened].every(texts => texts.includes('/goal pause') && texts.includes('Goal paused.\n\n')))
})

test('a turn that fails around a pause is told as failed, and found as the newest failure', () => {
  const asked: Event = [typed('hello', 'message-1'), 'turn-1']
  const told = ['hello', 'failed: usage-limit']
  // The daemon joins the answer and the failure in one row.
  const answeredFirst = [asked, pause, noGoal, failure]
  assert.equal(paged(answeredFirst).length, 3)
  assert.deepEqual(shown(answeredFirst), { live: told, reopened: told })
  assert.equal(newestFailure(paged(answeredFirst), driven, true), 'usage-limit')
  // Joined the other way round the answer hides the code, and the failure is still told.
  assert.deepEqual(shown([asked, pause, failure, noGoal]), { live: told, reopened: ['hello', 'failed: turn-failed'] })
  // An answer that never came is not looked for in a later turn, not in the failure of this one either.
  const later: Event[] = [asked, pause, failure, [typed('again', 'message-2'), 'turn-2'], [words('done', 'reply-2'), 'turn-2'], failure]
  const both = [...told, 'again', 'done', 'failed: usage-limit']
  assert.deepEqual(shown(later), { live: both, reopened: both })
  const cleared: Event[] = [asked, pause, [typed('/goal clear', 'message-2')], [words('Goal cleared.\n\n')]]
  const answered = ['hello', '/goal clear', 'Goal cleared.\n\n']
  assert.deepEqual(shown(cleared), { live: answered, reopened: answered })
  // One that follows a reply without a turn does not go on in it.
  const beside: Event[] = [asked, [words('Goal set: write it\n\n')], pause, noGoal, failure]
  const apart = ['hello', 'Goal set: write it\n\n', 'failed: usage-limit']
  assert.deepEqual(shown(beside), { live: apart, reopened: apart })
})

test('a goal command joins the turn at once, even where a message would end it', async () => {
  const { send, ask, said, calls } = setup()
  await ask('hello', 'turn-1')
  said('hello', 'turn-1')
  await send('/goal write it', { whenBusy: 'interrupt' })
  assert.equal(calls.sendAgentMessage.mock.lastCall![2].activeTurnBehavior, 'steer')
})
