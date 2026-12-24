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
import { memoryEarlier, noResources } from '../../agent-directory/tests/support/extensions.ts'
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

function setup(agent = able, resources = noResources) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot()]
  const report = vi.fn()
  const provider = agentProvider(agent, runtime, { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources }, report)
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
  const refused = async (words: string, code: string, scope: 'files' | 'conversation' | 'both' = 'files') => {
    calls.rewindAgent.mockRejectedValueOnce(new Error(words))
    await assert.rejects(channel.rewind!(native, { to: message('m1'), scope }, signal), failsWith(code, words))
  }
  await refused('The daemon went away', 'unknown-result')
  // Nothing was done, so nothing has to be checked.
  await refused('No file checkpoint found for message m1', 'invalid')
  await refused('The message to rewind to is no longer in the conversation', 'not-found')
  await refused('Another rewind of this conversation has not settled', 'busy')
  // With the files as well, they may have gone back already.
  await refused('Claude rewind target m1 is not in the tracked conversation', 'unknown-result', 'both')
  await refused('Claude rewind target m1 is not in the tracked conversation', 'unsupported', 'conversation')
  assert.equal(calls.refreshAgent.mock.calls.length, 6)
  state.agents = [agentSnapshot({ status: 'running' })]
  assert.ok(!(await actions()).includes('rewind-files'))
  await assert.rejects(channel.rewind!(native, { to: message('m1'), scope: 'files' }, signal), failsWith('busy'))
  assert.equal(calls.rewindAgent.mock.calls.length, 7)
  assert.ok(!setup(scripted).channel.rewind)
})

const entry = (seq: number, item: TimelineEntry['item'], turnId: string): TimelineEntry => ({ item, turnId, timestamp: '2026-12-22T00:00:00Z', seqStart: seq, seqEnd: seq })
const user = (id: string): TimelineEntry['item'] => ({ type: 'user_message', text: id, messageId: `native-${id}`, clientMessageId: id })
const reply = (text: string): TimelineEntry['item'] => ({ type: 'assistant_message', text })

test('a new Session gets the earlier conversation up to a message, once, before its own first message', async () => {
  const texts = new Map<string, string>()
  const { create, channel, calls, state, report } = setup(able, { ...noResources, earlier: memoryEarlier(texts) })
  const earlier = { ...native, id: brandString<NativeId>('earlier') }
  state.agents = [agentSnapshot({ id: 'earlier' })]
  const newest = [entry(5, user('m3'), 't3'), entry(6, reply('three'), 't3')]
  const older = [entry(1, user('m1'), 't1'), entry(2, reply('one'), 't1'), entry(3, user('m2'), 't2'), entry(4, reply('two'), 't2')]
  calls.fetchAgentTimeline.mockImplementation(async (_id, { direction }) => {
    const isTail = direction === 'tail'
    return { epoch: 'e', agent: null, entries: isTail ? newest : older, endCursor: { seq: 6 }, hasOlder: isTail, staleCursor: false }
  })
  const attachment = { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', title: 'Chat history', text: '[User] earlier' }
  let current = ''
  const target = () => state.agents.find(agent => agent.id === current)!
  const start = async (id: string, until?: string) => {
    calls.buildAgentForkContext.mockClear()
    const created = await create({ kind: 'session', native: earlier, ...until === undefined ? {} : { until: message(until) } }, id)
    current = created.native.id
    return calls.buildAgentForkContext.mock.calls
  }
  const send = async (id: string) => {
    target().status = 'idle'
    const ref = { ...native, id: brandString<NativeId>(current) }
    const receipt = await channel.send(ref, { operationId, prompt: [{ type: 'text', text: id }] }, message(id), signal)
    return [calls.sendAgentMessage.mock.lastCall?.[2].attachments, receipt.withoutOrigin]
  }
  assert.deepEqual(await start('one', 'm1'), [['earlier', { boundaryCursor: { epoch: 'e', seq: 2 } }]])
  assert.deepEqual(await start('two', 'm2'), [['earlier', { boundaryCursor: { epoch: 'e', seq: 4 } }]])
  assert.deepEqual(await start('three', 'm3'), [['earlier', {}]])
  // The mode was changed in the middle of the second answer, which sent a command of its own.
  older.push(entry(5, { type: 'user_message', text: '/goal pause', messageId: 'oa-goal-pause-1' }, 't2'), entry(6, reply('and more'), 't2'))
  newest.splice(0, 2, entry(7, user('m3'), 't3'), entry(8, reply('three'), 't3'))
  assert.deepEqual(await start('whole', 'm2'), [['earlier', { boundaryCursor: { epoch: 'e', seq: 6 } }]])
  await assert.rejects(start('none', 'gone'), failsWith('not-found'))
  const foreign = { ...native, instance: brandString<InstanceId>('elsewhere') }
  await assert.rejects(create({ kind: 'session', native: foreign }), failsWith('unsupported'))
  await start('all')
  // Every list of the daemon's agents has the metadata, so the conversation itself is not in it.
  assert.equal(target().metadata?.['oa.origin'], true)
  // The earlier Session is taken back before that point, and then gone. What was settled at creation still goes along.
  newest.length = 0
  older.length = 0
  state.agents = state.agents.filter(({ id }) => id !== 'earlier')
  calls.buildAgentForkContext.mockRejectedValue(new Error('Unknown agent'))
  calls.setAgentMetadata.mockRejectedValueOnce(new Error('not saved'))
  assert.deepEqual(await send('first'), [[attachment], undefined])
  assert.deepEqual([report.mock.calls.length, texts.has('all')], [1, true])
  assert.deepEqual(await send('again'), [[attachment], undefined])
  assert.deepEqual([await send('second'), texts.has('all')], [[undefined, undefined], false])
})

test('a first message goes out without an earlier conversation that is lost, says so once, and later ones go on', async () => {
  const texts = new Map<string, string>()
  const { create, channel, calls, state } = setup(able, { ...noResources, earlier: memoryEarlier(texts) })
  state.agents = [agentSnapshot({ id: 'earlier' })]
  const created = await create({ kind: 'session', native: { ...native, id: brandString<NativeId>('earlier') } })
  texts.clear()
  const send = async (id: string) => {
    state.agents.at(-1)!.status = 'idle'
    return channel.send(created.native, { operationId, prompt: [{ type: 'text', text: id }] }, message(id), signal)
  }
  assert.deepEqual(await send('first'), { operationId, messageId: 'first', status: 'accepted', withoutOrigin: true })
  assert.deepEqual(await send('second'), { operationId, messageId: 'second', status: 'accepted' })
  assert.ok(calls.sendAgentMessage.mock.calls.every(([, , options]) => options.attachments === undefined))
})

test('the history an agent leaves behind when it goes back is not listed as a Session made elsewhere', async () => {
  const { channel, provider, state, calls } = setup()
  const persisted = (sessionId: string) => ({ persistence: { provider: 'scripted', sessionId } })
  state.agents = [agentSnapshot({ ...persisted('old'), metadata: { 'oa.sessionId': 'oa-1' } })]
  state.recent = ['old', 'new', 'other'].map(providerHandleId => (
    { providerHandleId, cwd: '/work', title: providerHandleId, firstPromptPreview: null, lastActivityAt: '2026-12-22T00:00:00.000Z' }
  ))
  calls.rewindAgent.mockImplementation(async () => { Object.assign(state.agents[0]!, persisted('new')) })
  await channel.rewind!(native, { to: message('m1'), scope: 'conversation' }, signal)
  const listed = async () => (await provider.importable!({ hostId }, signal)).map(({ key }) => key)
  assert.deepEqual(await listed(), ['other'])
  // Files go back in place.
  calls.setAgentMetadata.mockClear()
  await channel.rewind!(native, { to: message('m1'), scope: 'files' }, signal)
  assert.equal(calls.setAgentMetadata.mock.calls.length, 0)
})

test('Sessions made elsewhere are listed until they are here, and one taken over asks before each tool like a new one', async () => {
  const { provider, create, calls, state } = setup({ ...able, openSessions: () => Promise.resolve(new Set(['s2', 'other'])) })
  const recent = (providerHandleId: string, title: string | null) => (
    { providerHandleId, cwd: '/work', title, firstPromptPreview: 'Fix it', lastActivityAt: '2026-12-22T00:00:00.000Z' }
  )
  state.agents = [agentSnapshot({ persistence: { provider: 'scripted', sessionId: 'here' }, metadata: { 'oa.sessionId': 'oa-here' } })]
  state.recent = [recent('here', 'Known'), recent('s1', null), recent('s2', 'Named')]
  const listed = await provider.importable!({ hostId, cwd: '/work' }, signal)
  const updatedAt = Date.parse('2026-12-22T00:00:00.000Z')
  assert.deepEqual(listed, [
    { agentId: 'scripted', key: 's1', title: 'Fix it', cwd: '/work', updatedAt, supplierId: 'official' },
    { agentId: 'scripted', key: 's2', title: 'Named', cwd: '/work', updatedAt, supplierId: 'official', isOpen: true },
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
  // On the agent's own account too it starts anew, with the user's instructions.
  assert.deepEqual(calls.refreshAgent.mock.calls.at(-1), ['imported-s1'])
  assert.equal(calls.createAgent.mock.calls.length, 0)
  await assert.rejects(create({ kind: 'import', key: 's1' }), failsWith('conflict'))
  // One the daemon took over although its answer was lost is listed, and taken over anew: it may have gone on in the terminal.
  delete state.agents.find(({ id }) => id === 'imported-s1')!.metadata
  assert.ok((await provider.importable!({ hostId, cwd: '/work' }, signal)).some(({ key, supplierId }) => key === 's1' && supplierId === 'official'))
  assert.equal((await create({ kind: 'import', key: 's1' })).native.id, 'imported-s1')
  assert.deepEqual([calls.importAgent.mock.calls.length, calls.deleteAgent.mock.calls], [2, [['imported-s1']]])
})

test('Sessions a connection keeps in a place of its own are listed with it, and taken over on it', async () => {
  const id = brandString<SupplierId>('work')
  const kept = (key: string, updatedAt: number) => ({ key, title: key, cwd: '/work', updatedAt })
  const keptSessions = vi.fn(() => Promise.resolve([kept('here', 9), kept('twice', 8), kept('far', Date.parse('2027-01-01'))]))
  const supplier = {
    id, label: 'Work', models: [], places: { AGENT_HOME: '/accounts/7' }, command: ['/bin/launcher'] as const,
    environment: () => Promise.resolve({ AGENT_HOME: '/accounts/7' }),
  }
  const openSessions = (supplierId?: SupplierId) => Promise.resolve(new Set(supplierId === id ? ['far'] : []))
  const agent = { ...able, suppliers: [supplier, { ...supplier, id: brandString<SupplierId>('relay'), places: undefined }], keptSessions, openSessions }
  const { provider, calls, state } = setup({ ...agent, launchArguments: ({ supplierId }) => [`--not=${supplierId}`] } as PaseoAgent)
  // The agent's own Session may have the same id as one of the connection, as after its file was copied.
  state.agents = [
    agentSnapshot({ persistence: { provider: 'scripted', sessionId: 'here' }, metadata: { 'oa.sessionId': 'oa-here', 'oa.supplierId': 'work', 'oa.places': supplier.places } }),
    agentSnapshot({ id: 'agent-2', persistence: { provider: 'scripted', sessionId: 'twice' }, metadata: { 'oa.sessionId': 'oa-twice' } }),
  ]
  state.recent = [{ providerHandleId: 's1', cwd: '/work', title: 'Own', firstPromptPreview: null, lastActivityAt: '2026-12-22T00:00:00.000Z' }]
  const listed = await provider.importable!({ hostId, cwd: '/work' }, signal)
  assert.deepEqual(listed.map(({ key, supplierId, isOpen }) => [key, supplierId, isOpen]), [
    ['far', 'work', true], ['s1', 'official', undefined], ['twice', 'work', undefined],
  ])
  assert.deepEqual(keptSessions.mock.calls, [['work', { cwd: '/work', limit: 200 }]])
  const take = (key: string) => provider.create({
    proposedId: brandString<OaSessionId>('oa-1'), resources: { carried: { pluginIds: [], mcpServerIds: [] }, origin: { kind: 'import', key } },
    input: { operationId, hostId, agentId: scripted.id, cwd: '/work', supplierId: id },
  }, signal)
  await assert.rejects(take('twice'), failsWith('conflict'))
  assert.equal(calls.importAgent.mock.calls.length, 0)
  const taken = await take('far')
  assert.equal(taken.supplierId, 'work')
  // The connection is in place before the daemon opens the Session, and named to the runtime's plugin.
  assert.deepEqual(calls.importAgent.mock.calls[0]?.[0].labels, { 'oa.supplierId': 'work' })
  const supplied = calls.invokePluginRpc.mock.calls.findIndex(([, method]) => method === 'supply')
  assert.ok(calls.invokePluginRpc.mock.invocationCallOrder[supplied]! < calls.importAgent.mock.invocationCallOrder[0]!)
  assert.deepEqual(state.agents.find(({ id: key }) => key === 'imported-far')?.metadata?.['oa.places'], supplier.places)
  // The daemon opened it without what it brings, so it is started anew with that before it gets its mode.
  const prepared = calls.invokePluginRpc.mock.calls.find(([, method]) => method === 'prepare')?.[2]
  assert.deepEqual((prepared as { arguments: string[] }).arguments, ['--not=work'])
  assert.deepEqual(calls.refreshAgent.mock.calls, [['imported-far']])
  const [renewed] = calls.refreshAgent.mock.invocationCallOrder
  assert.ok(calls.setAgentMetadata.mock.invocationCallOrder[0]! < renewed! && renewed! < calls.setAgentMode.mock.invocationCallOrder[0]!)
})

test('a directory is given to a Session by starting its agent anew, and taken back when it does not start', async () => {
  const { channel, calls, state } = setup()
  state.agents[0]!.metadata = { 'oa.sessionId': 'oa-1' }
  const kept = () => (state.agents[0]!.metadata?.['oa.launch'] as { directories: string[] }).directories
  await channel.addDirectory!(native, '/more', signal)
  await channel.addDirectory!(native, '/more', signal)
  assert.deepEqual([kept(), calls.refreshAgent.mock.calls.length], [['/more'], 1])
  const prepared = calls.invokePluginRpc.mock.calls.filter(([, method]) => method === 'prepare').map(([, , input]) => (input as { arguments: string[] }).arguments)
  assert.deepEqual(prepared, [['--dir=/more']])
  calls.refreshAgent.mockRejectedValueOnce(new Error('no start'))
  await assert.rejects(channel.addDirectory!(native, '/other', signal), failsWith('directory-restored'))
  assert.deepEqual([kept(), calls.refreshAgent.mock.calls.length], [['/more'], 3])
  const failures = [new Error('no start'), new Error('no way back')]
  for (const failure of failures) calls.refreshAgent.mockRejectedValueOnce(failure)
  await assert.rejects(channel.addDirectory!(native, '/other', signal), ({ code, cause }: { code: string; cause: { cause: Error }[] }) => (
    code === 'directory-unconfirmed' && isDeepStrictEqual(cause.map(each => each.cause), failures)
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
