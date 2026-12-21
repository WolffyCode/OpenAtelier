/** Going back in a conversation, going on with it in another Session, and taking over one made in a terminal. */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeOrigin, NativeRef } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { MessageId, OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '../src/agent.ts'
import type { TimelineEntry } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { marked } from '../src/marks.ts'
import { agentProvider } from '../src/provider.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next, scripted, scriptedKey } from './fake-paseo.ts'

const { signal } = new AbortController()
const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const operationId = brandString<OperationId>('op')
const message = (id: string) => brandString<MessageId>(id)
const failsWith = (code: string, reason?: string) => (error: unknown) => (
  error instanceof ProviderFailure && error.code === code && (reason === undefined || error.reason === reason)
)
const able: PaseoAgent = {
  ...scripted, rewinds: ['conversation', 'files'], importsSessions: true, reportsLimits: true, takesDirectories: true,
  launchArguments: ({ directories }) => directories.map(path => `--dir=${path}`),
}

function setup(agent = able) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot()]
  const report = vi.fn()
  const provider = agentProvider(agent, runtime, { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }, report)
  const create = (origin: NativeOrigin, id = 'oa-1') => provider.create({
    proposedId: brandString<OaSessionId>(id), resources: { carried: { pluginIds: [], mcpServerIds: [] }, origin },
    input: { operationId, hostId, agentId: scripted.id, cwd: '/work' },
  }, signal)
  const actions = async () => {
    const frame = await next(provider.sessions(signal)[Symbol.asyncIterator]())
    return frame.kind === 'baseline' ? frame.entries[0]?.actions ?? [] : []
  }
  return { ...paseo, provider, channel: provider.channel!, create, actions, report }
}

test('goes back only between turns, starts a closed agent for it, and says in the daemon\'s words why it did not', async () => {
  const { channel, calls, state, actions } = setup()
  const back = ['rewind-conversation', 'rewind-files', 'add-directory'] as const
  const offered = await actions()
  assert.deepEqual(back.filter(action => offered.includes(action)), back)
  await channel.rewind!(native, { to: message('m1'), scope: 'both' }, signal)
  assert.deepEqual([calls.rewindAgent.mock.calls, calls.refreshAgent.mock.calls], [[['agent-1', 'm1', 'both']], []])
  state.agents = [agentSnapshot({ status: 'closed', persistence: { provider: 'scripted', sessionId: 's' } })]
  const refused = async (words: string, code: string) => {
    calls.rewindAgent.mockRejectedValueOnce(new Error(words))
    await assert.rejects(channel.rewind!(native, { to: message('m1'), scope: 'files' }, signal), failsWith(code, words))
  }
  await refused('The daemon went away', 'unknown-result')
  // Nothing was done, so nothing has to be checked.
  await refused('No file checkpoint found for message m1', 'invalid')
  await refused('The message to rewind to is no longer in the conversation', 'not-found')
  await refused('Another rewind of this conversation has not settled', 'busy')
  assert.equal(calls.refreshAgent.mock.calls.length, 4)
  state.agents = [agentSnapshot({ status: 'running' })]
  assert.ok(!(await actions()).includes('rewind-files'))
  await assert.rejects(channel.rewind!(native, { to: message('m1'), scope: 'files' }, signal), failsWith('busy'))
  assert.equal(calls.rewindAgent.mock.calls.length, 5)
  assert.ok(!setup(scripted).channel.rewind)
})

const entry = (seq: number, item: TimelineEntry['item'], turnId: string): TimelineEntry => ({ item, turnId, timestamp: '2026-12-22T00:00:00Z', seqStart: seq, seqEnd: seq })
const user = (id: string): TimelineEntry['item'] => ({ type: 'user_message', text: id, messageId: `native-${id}`, clientMessageId: id })
const reply = (text: string): TimelineEntry['item'] => ({ type: 'assistant_message', text })

test('a new Session gets the earlier conversation up to a message, once, before its own first message', async () => {
  const { create, channel, calls, state, report } = setup()
  const earlier = { ...native, id: brandString<NativeId>('earlier') }
  state.agents = [agentSnapshot({ id: 'earlier' })]
  const newest = [entry(5, user('m3'), 't3'), entry(6, reply('three'), 't3')]
  const older = [entry(1, user('m1'), 't1'), entry(2, reply('one'), 't1'), entry(3, user('m2'), 't2'), entry(4, reply('two'), 't2')]
  calls.fetchAgentTimeline.mockImplementation(async (_id, { direction }) => {
    const isTail = direction === 'tail'
    return { epoch: 'e', agent: null, entries: isTail ? newest : older, endCursor: { seq: 6 }, hasOlder: isTail, staleCursor: false }
  })
  const text = { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', title: 'Chat history', text: '[User] earlier' }
  let current = ''
  const start = async (id: string, until?: string) => {
    const created = await create({ kind: 'session', native: earlier, ...until === undefined ? {} : { until: message(until) } }, id)
    current = created.native.id
    return state.agents.find(agent => agent.id === current)!
  }
  const send = async (id: string) => {
    state.agents.find(agent => agent.id === current)!.status = 'idle'
    calls.buildAgentForkContext.mockClear()
    const target = { ...native, id: brandString<NativeId>(current) }
    await channel.send(target, { operationId, prompt: [{ type: 'text', text: id }] }, message(id), signal)
    return [calls.sendAgentMessage.mock.lastCall?.[2].attachments, calls.buildAgentForkContext.mock.calls]
  }
  for (const [until, seq] of [['m1', 2], ['m2', 4]] as const) {
    const agent = await start(until, until)
    // Every list of the daemon's agents has the metadata, so the conversation itself is not in it.
    assert.deepEqual(agent.metadata?.['oa.origin'], { agentId: 'earlier', until })
    assert.deepEqual(await send(`to ${until}`), [[text], [['earlier', { boundaryCursor: { epoch: 'e', seq } }]]])
  }
  await assert.rejects(start('none', 'gone'), failsWith('not-found'))
  const foreign = { ...native, instance: brandString<InstanceId>('elsewhere') }
  await assert.rejects(create({ kind: 'session', native: foreign }), failsWith('unsupported'))
  // All of it means all of it at that time: what is said there later does not go along.
  await start('all')
  newest.push(entry(7, user('m4'), 't4'), entry(8, reply('four'), 't4'))
  calls.setAgentMetadata.mockRejectedValueOnce(new Error('not saved'))
  const whole = [[text], [['earlier', { boundaryCursor: { epoch: 'e', seq: 6 } }]]]
  assert.deepEqual(await send('first'), whole)
  assert.equal(report.mock.calls.length, 1)
  assert.deepEqual(await send('again'), whole)
  assert.deepEqual(await send('second'), [undefined, []])
  await start('lost', 'm3')
  newest.length = 0
  await assert.rejects(send('too late'), failsWith('not-found', 'The earlier conversation was taken back'))
})

test('Sessions made elsewhere are listed until they are here, and one taken over asks before each tool like a new one', async () => {
  const { provider, create, calls, state } = setup({ ...able, openSessions: () => Promise.resolve(new Set(['s2', 'other'])) })
  const recent = (providerHandleId: string, title: string | null) => (
    { providerHandleId, cwd: '/work', title, firstPromptPreview: 'Fix it', lastActivityAt: '2026-12-22T00:00:00.000Z' }
  )
  state.agents = [agentSnapshot({ persistence: { provider: 'scripted', sessionId: 'here' } })]
  state.recent = [recent('here', 'Known'), recent('s1', null), recent('s2', 'Named')]
  const listed = await provider.importable!({ hostId, cwd: '/work' }, signal)
  const updatedAt = Date.parse('2026-12-22T00:00:00.000Z')
  assert.deepEqual(listed, [
    { agentId: 'scripted', key: 's1', title: 'Fix it', cwd: '/work', updatedAt }, { agentId: 'scripted', key: 's2', title: 'Named', cwd: '/work', updatedAt, isOpen: true },
  ])
  assert.deepEqual(calls.fetchRecentProviderSessions.mock.calls[0], [{ providers: ['scripted'], limit: 200, cwd: '/work' }])
  // Two requests at once, each with its own Session: only one takes it over.
  const both = await Promise.allSettled([create({ kind: 'import', key: 's1' }, 'oa-2'), create({ kind: 'import', key: 's1' }, 'oa-3')])
  assert.deepEqual(both.map(({ status }) => status), ['fulfilled', 'rejected'])
  assert.equal(calls.importAgent.mock.calls.length, 1)
  state.agents = state.agents.filter(({ id }) => id !== 'imported-s1')
  calls.importAgent.mockClear()
  calls.setAgentMode.mockClear()
  const taken = await create({ kind: 'import', key: 's1' })
  assert.deepEqual([taken.claimedId, taken.modeId, taken.supplierId], ['oa-1', 'default', 'official'])
  assert.deepEqual(calls.setAgentMode.mock.calls, [['imported-s1', 'default']])
  assert.equal(calls.createAgent.mock.calls.length, 0)
  await assert.rejects(create({ kind: 'import', key: 's1' }), failsWith('conflict'))
  // One the daemon took over although its answer was lost is claimed, not taken over twice.
  delete state.agents.find(({ id }) => id === 'imported-s1')!.metadata
  assert.equal((await create({ kind: 'import', key: 's1' })).native.id, 'imported-s1')
  assert.equal(calls.importAgent.mock.calls.length, 1)
})

test('a directory is given to a Session by starting its agent anew, and taken back when it does not start', async () => {
  const { channel, calls, state } = setup()
  state.agents[0]!.metadata = { 'oa.sessionId': 'oa-1' }
  const kept = () => (state.agents[0]!.metadata?.['oa.launch'] as { directories: string[] }).directories
  await channel.addDirectory!(native, '/more', signal)
  await channel.addDirectory!(native, '/more', signal)
  assert.deepEqual([kept(), calls.refreshAgent.mock.calls.length], [['/more'], 1])
  const prepared = calls.invokePluginRpc.mock.calls.map(([, , input]) => (input as { arguments: string[] }).arguments)
  assert.deepEqual(prepared, [['--dir=/more']])
  calls.refreshAgent.mockRejectedValueOnce(new Error('no start'))
  await assert.rejects(channel.addDirectory!(native, '/other', signal), failsWith('unknown-result'))
  assert.deepEqual([kept(), calls.refreshAgent.mock.calls.length], [['/more'], 3])
  const failures = [new Error('no start'), new Error('no way back')]
  for (const failure of failures) calls.refreshAgent.mockRejectedValueOnce(failure)
  await assert.rejects(channel.addDirectory!(native, '/other', signal), ({ cause }: { cause: { cause: Error }[] }) => (
    isDeepStrictEqual(cause.map(each => each.cause), failures)
  ))
  state.agents[0]!.status = 'running'
  await assert.rejects(channel.addDirectory!(native, '/third', signal), failsWith('busy'))
})

test('allowances come from a Session that runs on the account, and there are none without one', async () => {
  const { provider, calls, state } = setup()
  const window = { id: 'five_hour', label: 'Session', usedPct: 40, resetsAt: '2026-12-22T00:00:00.000Z' }
  state.usage = [
    { report: { status: 'available', windows: [window, { id: 'w', label: 'Weekly', usedPct: null }, { id: 'o', label: 'Opus', usedPct: 7 }] } },
    { report: { status: 'error', error: 'offline' } },
  ]
  const query = { hostId, agentId: scripted.id }
  assert.deepEqual(await provider.limits!(query, signal), [
    { name: 'Session', usedPercent: 40, resetsAt: Date.parse(window.resetsAt) }, { name: 'Opus', usedPercent: 7 },
  ])
  assert.deepEqual(calls.listUsageReports.mock.calls, [[{ agentId: 'agent-1' }]])
  assert.deepEqual(await provider.limits!({ ...query, supplierId: brandString<SupplierId>('relay') }, signal), [])
  state.agents[0]!.metadata = { 'oa.supplierId': 'relay' }
  assert.deepEqual(await provider.limits!(query, signal), [])
  assert.equal(calls.listUsageReports.mock.calls.length, 1)
})

test('marks of one kind do not pile up: the oldest go, and what is marked again stays once', () => {
  const metadata = { 'oa.sessionId': 's', ...Object.fromEntries(Array.from({ length: 201 }, (_, index) => [`m.${String(index)}`, true])) }
  assert.deepEqual(marked(metadata, 'm.', 'new', true), { 'm.0': null, 'm.1': null, 'm.new': true })
  assert.deepEqual(marked(metadata, 'm.', '200', true), { 'm.0': null, 'm.200': true })
  assert.deepEqual(marked(undefined, 'm.', 'a', { refused: true }), { 'm.a': { refused: true } })
})
