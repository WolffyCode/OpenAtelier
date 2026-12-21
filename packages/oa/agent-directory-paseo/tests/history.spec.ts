/** Going back in a conversation, going on with it in another Session, and taking over one made in a terminal. */
import assert from 'node:assert/strict'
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
  calls.rewindAgent.mockRejectedValueOnce(new Error('No file checkpoint'))
  await assert.rejects(channel.rewind!(native, { to: message('m1'), scope: 'files' }, signal), failsWith('unknown-result', 'No file checkpoint'))
  assert.equal(calls.refreshAgent.mock.calls.length, 1)
  state.agents = [agentSnapshot({ status: 'running' })]
  assert.ok(!(await actions()).includes('rewind-files'))
  await assert.rejects(channel.rewind!(native, { to: message('m1'), scope: 'files' }, signal), failsWith('busy'))
  assert.equal(calls.rewindAgent.mock.calls.length, 2)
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
  const until = async (id: string) => {
    calls.buildAgentForkContext.mockClear()
    await create({ kind: 'session', native: earlier, until: message(id) }, id)
    return calls.buildAgentForkContext.mock.calls[0]
  }
  assert.deepEqual(await until('m1'), ['earlier', { boundaryCursor: { epoch: 'e', seq: 2 } }])
  assert.deepEqual(await until('m2'), ['earlier', { boundaryCursor: { epoch: 'e', seq: 4 } }])
  assert.deepEqual(await until('m3'), ['earlier', {}])
  await assert.rejects(until('gone'), failsWith('not-found'))
  const foreign = { ...native, instance: brandString<InstanceId>('elsewhere') }
  await assert.rejects(create({ kind: 'session', native: foreign }), failsWith('unsupported'))
  const created = await create({ kind: 'session', native: earlier })
  const target = state.agents.find(({ id }) => id === created.native.id)!
  const send = async (id: string) => {
    target.status = 'idle'
    await channel.send(created.native, { operationId, prompt: [{ type: 'text', text: id }] }, message(id), signal)
    return calls.sendAgentMessage.mock.lastCall?.[2]
  }
  calls.setAgentMetadata.mockRejectedValueOnce(new Error('not saved'))
  const text = { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', title: 'Chat history', text: '[User] earlier' }
  assert.deepEqual(await send('first'), { messageId: 'first', activeTurnBehavior: 'interrupt', attachments: [text] })
  assert.equal(report.mock.calls.length, 1)
  assert.deepEqual(await send('again'), { messageId: 'again', activeTurnBehavior: 'interrupt', attachments: [text] })
  assert.deepEqual(await send('second'), { messageId: 'second', activeTurnBehavior: 'interrupt' })
})

test('Sessions made elsewhere are listed until they are here, and one taken over asks before each tool like a new one', async () => {
  const { provider, create, calls, state } = setup()
  const recent = (providerHandleId: string, title: string | null) => (
    { providerHandleId, cwd: '/work', title, firstPromptPreview: 'Fix it', lastActivityAt: '2026-12-22T00:00:00.000Z' }
  )
  state.agents = [agentSnapshot({ persistence: { provider: 'scripted', sessionId: 'here' } })]
  state.recent = [recent('here', 'Known'), recent('s1', null), recent('s2', 'Named')]
  const listed = await provider.importable!({ hostId, cwd: '/work' }, signal)
  const updatedAt = Date.parse('2026-12-22T00:00:00.000Z')
  assert.deepEqual(listed, [
    { agentId: 'scripted', key: 's1', title: 'Fix it', cwd: '/work', updatedAt }, { agentId: 'scripted', key: 's2', title: 'Named', cwd: '/work', updatedAt },
  ])
  assert.deepEqual(calls.fetchRecentProviderSessions.mock.calls[0], [{ providers: ['scripted'], limit: 200, cwd: '/work' }])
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
