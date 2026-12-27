/** What goes to the daemon as a conversation moves, and what is told when that does not come about. */
import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { AgentId, Destination, MessageId, OperationId, PromptBlock, SupplierId } from '@openatelier/agent-contracts/public'
import { type PaseoAgent, providerKey } from '../src/agent.ts'
import type { AgentSnapshot } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { PaseoOptions } from '../src/options.ts'
import { queuedMoves } from '../src/moves.ts'
import { conversationItem } from '../src/rows.ts'
import { nativeSession, PaseoSessions } from '../src/sessions.ts'
import { currentKeys, endedSegments, movesOf, moving, reconnected, segmentsOf } from '../src/standing.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, noLaunches, providerSnapshot, scripted } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const signal = new AbortController().signal
const official = brandString<SupplierId>('official')
const other: PaseoAgent = { ...scripted, id: brandString<AgentId>('other'), provider: 'other', label: 'Other' }
const to: Destination = { agentId: other.id, supplierId: official, modelId: 'sonnet', modeId: 'default' }
const messageId = brandString<MessageId>('message-1')
const image = { type: 'image', mimeType: 'image/png', data: 'cGljdHVyZQ==' } as const
const words = (...more: PromptBlock[]) => ({ operationId: brandString<OperationId>('move'), prompt: [{ type: 'text', text: 'go on' } as const, ...more] })
const native: NativeRef = { provider: providerKey(scripted), instance, id: brandString<NativeId>('agent-1') }
const move = { from: scripted.id, to }

function setup(more: Partial<PaseoAgent> = {}) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  paseo.state.entries = [providerSnapshot(), providerSnapshot({ provider: other.provider })]
  const agent = agentSnapshot({
    persistence: { provider: 'scripted', sessionId: 'first' },
    metadata: { 'oa.sessionId': 'oa-1', 'oa.left.before': true, 'oa.goal': 'finish', 'oa.launch': { personaId: 'reviewer' } },
  })
  paseo.state.agents = [agent]
  const report = vi.fn()
  // Read anew each time, as a connection that is started elsewhere takes the place of the one before.
  const taker: PaseoAgent = Object.defineProperties({ ...other }, Object.getOwnPropertyDescriptors(more))
  const options = new PaseoOptions(runtime, instance, taker, noLaunches)
  const sessions = new PaseoSessions(runtime, instance, taker, options, {
    launches: noLaunches, report, claims: new Map(), agents: [scripted, taker],
  })
  return { ...paseo, agent, switched: paseo.calls.switchAgentProvider, report, sessions }
}

/** The daemon answered that it did not do it, as the official client tells it. */
const refusal = (message: string) => Object.assign(new Error(message), { name: 'AgentProviderSwitchError' })
const failsWith = (code: string, reason?: string) => (error: unknown) => (
  error instanceof ProviderFailure && error.code === code && (reason === undefined || error.reason === reason)
)

let run: ReturnType<typeof setup>
beforeEach(() => { run = setup() })

test('the message goes with the move, with its images, and what the other agent has no use for stays behind', async () => {
  const { sessions, calls, switched, agent, report } = run
  const { receipt, session } = await sessions.moveHere(native, words(image), move, messageId, signal)
  assert.deepEqual([receipt.status, receipt.messageId, session?.agentId], ['accepted', messageId, other.id])
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
  const [id, asked] = switched.mock.calls[0]!
  assert.partialDeepStrictEqual(asked, { provider: 'other', model: 'sonnet', modeId: 'default', text: 'go on', messageId })
  assert.deepEqual([id, asked.images], [agent.id, [{ data: image.data, mimeType: image.mimeType }]])
  // Known before the process of the other agent starts, which finds its connection by it.
  assert.ok(calls.setAgentMetadata.mock.invocationCallOrder[0]! < switched.mock.invocationCallOrder[0]!)
  assert.equal(agent.metadata?.['oa.goal'], undefined)
  assert.ok(!('personaId' in (agent.metadata?.['oa.launch'] as object)))
  assert.deepEqual(endedSegments(agent).map(({ agentId, keys }) => [agentId, keys]), [[scripted.id, ['first', 'before']]])
  assert.deepEqual(currentKeys(agent), ['other-session'])
  assert.equal(report.mock.calls.length, 0)
})

test('one the daemon refuses leaves the conversation as it was, and the same message may move it later', async () => {
  const { sessions, switched, agent } = run
  const before = nativeSession(scripted, agent, instance, 'srv')
  switched.mockRejectedValueOnce(refusal('spawn failed'))
  await assert.rejects(sessions.moveHere(native, words(), move, messageId, signal), failsWith('not-switched', 'spawn failed'))
  assert.deepEqual(nativeSession(scripted, agent, instance, 'srv'), before)
  await sessions.moveHere(native, words(), move, messageId, signal)
  assert.equal(agent.provider, 'other')
})

test('one that failed after the move is told by whether the message arrived', async () => {
  const { sessions, switched, agent, state } = run
  switched.mockImplementationOnce(async () => {
    agent.provider = 'other'
    throw refusal('the first turn did not start')
  })
  await assert.rejects(sessions.moveHere(native, words(), move, messageId, signal), failsWith('unsupported', 'the first turn did not start'))
  assert.equal(nativeSession(other, agent, instance, 'srv')?.agentId, other.id)
  // The same with the message in the history.
  agent.provider = 'scripted'
  const next = brandString<MessageId>('message-2')
  switched.mockImplementationOnce(async () => {
    agent.provider = 'other'
    state.turns.set(agent.id, [{ item: { type: 'user_message', text: 'go on', messageId: next } }])
    throw refusal('lost the answer')
  })
  assert.equal((await sessions.moveHere(native, words(), move, next, signal)).receipt.status, 'accepted')
})

test('the history tells who took over from whom, and how much it was given', async () => {
  const { sessions, agent } = run
  await sessions.moveHere(native, words(), move, messageId, signal)
  const context = { includedItems: 12, truncated: true, charCount: 10, budgetChars: 10 }
  const item = { type: 'provider_switch', fromProvider: 'scripted', toProvider: 'other', fromSessionId: 'first', context } as const
  const moves = movesOf(other, agent)
  assert.deepEqual(conversationItem(item, 'row', { ...scripted, isOwnAccount: true, notes: new Map(), moves }), { kind: 'update', update: {
    sessionUpdate: 'agent_change', from: { agentId: scripted.id, supplierId: official, modelId: 'opus' },
    to: { agentId: other.id, supplierId: official }, itemCount: 12, isShortened: true,
  } })
})

test('without an answer nobody says that it did not move, and no other message goes meanwhile', async () => {
  const { sessions, switched } = run
  switched.mockRejectedValueOnce(new Error('Connection lost'))
  await assert.rejects(sessions.moveHere(native, words(), move, messageId, signal), failsWith('unknown-result'))
  await assert.rejects(sessions.moveHere(native, words(), move, brandString<MessageId>('message-2'), signal), failsWith('busy'))
  assert.equal(switched.mock.calls.length, 1)
})

test('nothing is asked of the daemon for a model that is not there or while a turn runs', async () => {
  const { sessions, switched, agent, calls } = run
  await assert.rejects(sessions.moveHere(native, words(), { ...move, to: { ...to, modelId: 'gone' } }, messageId, signal), failsWith('not-switched'))
  agent.pendingPermissions = [{ id: 'p', provider: 'scripted', name: 'Bash', kind: 'tool' }]
  await assert.rejects(sessions.moveHere(native, words(), move, messageId, signal), failsWith('busy'))
  assert.deepEqual([switched.mock.calls.length, calls.setAgentMetadata.mock.calls.length], [0, 0])
})

test('one that waits is a plan until its turn comes: the conversation is where it was, and two connections never wait for one provider', async () => {
  const relay = (id: string) => ({ id: brandString<SupplierId>(id), label: id, models: [{ id: 'far', label: 'Far', description: '', strengths: [] }], environment: () => Promise.resolve({ KEY: id }) })
  const { sessions, switched, agent, calls } = run = setup({ suppliers: [relay('one'), relay('two')] })
  const before = nativeSession(scripted, agent, instance, 'srv')
  const queue = (name: string, supplierId: string, modelId = 'far') => sessions.moveHere(
    native, { ...words(), whenBusy: 'queue' }, { ...move, to: { ...to, supplierId: brandString<SupplierId>(supplierId), modelId } }, brandString<MessageId>(name), signal,
  )
  switched.mockResolvedValue({ deliveryStatus: 'queued' })
  assert.deepEqual(await queue('m1', 'one'), { receipt: { operationId: 'move', messageId: 'm1', status: 'accepted', isQueued: true } })
  assert.deepEqual(nativeSession(scripted, agent, instance, 'srv'), before)
  await queue('m2', 'two')
  const [first, second] = switched.mock.calls.map(([, options]) => options)
  assert.deepEqual([first?.activeTurnBehavior, first?.provider, first?.provider === second?.provider], ['queue', 'other', false])
  assert.deepEqual([...queuedMoves(agent.metadata)].map(([id, { supplierId }]) => [id, supplierId]), [['m1', 'one'], ['m2', 'two']])
  // Refused before or by the daemon it leaves no plan behind.
  await assert.rejects(queue('m3', 'one', 'gone'), failsWith('not-switched'))
  switched.mockRejectedValueOnce(refusal('already has 100 queued messages'))
  await assert.rejects(queue('m4', 'one'), failsWith('not-switched', 'already has 100 queued messages'))
  assert.deepEqual([...queuedMoves(agent.metadata).keys()], ['m1', 'm2'])
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
})

test('one sent between turns that has to wait for others is a plan as well', async () => {
  const { sessions, switched, agent } = run
  switched.mockResolvedValueOnce({ deliveryStatus: 'queued' })
  const { receipt, session } = await sessions.moveHere(native, words(), move, messageId, signal)
  assert.deepEqual([receipt.isQueued, session, agent.provider], [true, undefined, 'scripted'])
  assert.deepEqual([...queuedMoves(agent.metadata).keys()], [messageId])
})

test('each part keeps what is needed to read it, over connections in one place and a way back', () => {
  const at = (minute: number) => `2026-12-15T00:0${String(minute)}:00.000Z`
  const change = (agent: AgentSnapshot, patch: object, more: Partial<AgentSnapshot> = {}): AgentSnapshot => (
    { ...agent, ...more, metadata: { ...agent.metadata, ...patch } }
  )
  vi.useFakeTimers()
  try {
    const persistence = (sessionId: string) => ({ provider: 'scripted', sessionId })
    // Not a word yet, so its agent has recorded nothing.
    let agent = agentSnapshot({ createdAt: at(1), metadata: { 'oa.sessionId': 'oa-1', 'oa.places': { HOME_OF_AGENT: '/own' } }, persistence: persistence('a') })
    vi.setSystemTime(at(2))
    const elsewhere = { provider: 'other', supplierId: official, places: undefined }
    agent = change(agent, moving(scripted, agent, elsewhere, Date.now()), { provider: 'other', persistence: persistence('b'), lastUserMessageAt: at(3) })
    vi.setSystemTime(at(4))
    agent = change(agent, reconnected(agent, brandString<SupplierId>('relay')))
    vi.setSystemTime(at(5))
    const back = { provider: 'scripted', supplierId: official, places: { HOME_OF_AGENT: '/own' } }
    agent = change(agent, moving(other, agent, back, Date.now()), { provider: 'scripted', persistence: persistence('c') })
    const [first, second, third] = segmentsOf(scripted, agent)
    const time = (minute: number) => Date.parse(at(minute))
    assert.deepEqual(first, {
      id: 'oa-1/0', agentId: scripted.id, modelId: 'opus', suppliers: [{ supplierId: official, since: time(1) }], endedAt: time(2),
      records: { keys: ['a'], places: { HOME_OF_AGENT: '/own' } },
    })
    assert.deepEqual(second, {
      id: 'oa-1/1', agentId: other.id, modelId: 'opus', lastPromptAt: time(3), endedAt: time(5), records: { keys: ['b'], places: {} },
      suppliers: [{ supplierId: official, since: time(2) }, { supplierId: 'relay', since: time(4) }],
    })
    // The message that is to come with the move is not there yet, and the one before was of another part.
    assert.deepEqual(third, { id: 'oa-1/2', agentId: scripted.id, modelId: 'opus', suppliers: [{ supplierId: official, since: time(5) }] })
    assert.deepEqual(currentKeys(agent), ['c'])
  } finally {
    vi.useRealTimers()
  }
})

test('only the remembered controls still available on the destination reach its command', async () => {
  const { state, sessions, switched } = run
  state.controls = [{ type: 'toggle', key: 'fast_mode', label: 'Fast', defaultValue: false }]
  const config = [{ configId: 'fast_mode', value: true }, { configId: 'other', value: true }]
  await sessions.moveHere(native, words(), { ...move, to: { ...to, config } }, messageId, signal)
  assert.deepEqual(switched.mock.calls[0]![1].providerOptions, { fast_mode: true })
})
