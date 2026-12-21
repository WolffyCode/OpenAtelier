/** A request about an MCP tool whose call only the history names: when it is shown with it, and what is approved then. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConversationFrame, Pending, RequestId } from '@openatelier/agent-contracts/public'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import type { PaseoAgent, PermissionRequest } from '../src/agent.ts'
import type { AgentSnapshot, TimelineEntry } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { agentProvider } from '../src/provider.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, next, scripted, scriptedKey } from './fake-paseo.ts'

type Item = TimelineEntry['item']
type Call = Extract<Item, { type: 'tool_call' }>

const { signal } = new AbortController()
const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const mcp = { server: 'keeper', tool: 'read_word' }
const timestamp = '2026-12-22T00:00:00.000Z'
/** Asks about MCP tools as Codex does through the daemon: neither the call nor its input is in the request. */
const agent: PaseoAgent = {
  ...scripted, callIn: () => undefined,
  takesInputFromHistory: (request, sessionId) => request.mcp !== undefined && request.metadata?.threadId === sessionId,
  unshownIn: ({ call }) => (call ? undefined : 'The input is not shown'),
}
const request = (id: string, patch: Partial<PermissionRequest> = {}): AgentSnapshot['pendingPermissions'][number] => (
  { id, provider: scripted.provider, name: 'keeper.read_word', kind: 'tool', mcp, metadata: { threadId: 'thread' }, ...patch }
)
const running = (callId: string, input: unknown = { colour: 'teal' }, patch: Partial<Call> = {}) => (
  {
    type: 'tool_call', callId, name: 'keeper.read_word', mcp, status: 'running', error: null,
    detail: { type: 'unknown', input, output: null }, ...patch,
  } as Call
)
const entry = (seq: number, item: Item, turnId = 'turn'): TimelineEntry => ({ timestamp, seqStart: seq, seqEnd: seq, turnId, item })

function setup(requests: AgentSnapshot['pendingPermissions'], entries: TimelineEntry[], patch: Partial<AgentSnapshot> = {}) {
  const paseo = fakePaseo()
  const { state, calls } = paseo
  const { runtime } = fakeRuntime(paseo.client)
  const options = { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }
  const { channel } = agentProvider(agent, runtime, options, vi.fn())
  state.agents = [agentSnapshot({
    status: 'running', activeTurn: { turnId: 'turn' }, persistence: { provider: 'scripted', sessionId: 'thread' },
    pendingPermissions: requests, ...patch,
  } as Partial<AgentSnapshot>)]
  const history = (rows: TimelineEntry[]) => { state.pages.set('agent-1', { epoch: 'e', entries: rows, endSeq: rows.length, hasOlder: false }) }
  history(entries)
  const follow = async () => {
    const frames = channel!.follow(native, undefined, signal)[Symbol.asyncIterator]()
    const baseline = await next(frames)
    assert.ok(baseline.kind === 'baseline')
    return { frames, pending: baseline.page.pending }
  }
  const answer = (id: string, optionId: string) => channel!.respond(native, brandString<RequestId>(id), { kind: 'permission', optionId }, signal)
  return { ...paseo, state, calls, history, follow, answer }
}

/** @returns The next frame about rows or requests. */
async function shownNext(frames: AsyncIterator<ConversationFrame>): Promise<ConversationFrame> {
  const frame = await next(frames)
  return frame.kind === 'state' ? shownNext(frames) : frame
}
const allowIn = (pending: Pending | undefined) => (
  pending?.kind === 'permission' ? pending.options.find(({ kind }) => kind === 'allow_once')?.optionId : undefined
)
const requestsIn = (frame: ConversationFrame) => (frame.kind === 'pending' ? frame.requests : assert.fail(frame.kind))

test('the call that runs is shown with its whole input, and approved as it was shown', async () => {
  const { follow, answer, calls } = setup([request('p1')], [entry(1, running('c1'))])
  const { pending: [shown] } = await follow()
  assert.ok(shown?.kind === 'permission')
  assert.deepEqual([shown.toolCallId, shown.detail], ['c1', { kind: 'call', ...mcp, input: JSON.stringify({ colour: 'teal' }, null, 2) }])
  await answer('p1', allowIn(shown)!)
  assert.deepEqual(calls.respondToPermissionAndWait.mock.calls.map(([, id, response]) => [id, response]), [['p1', { behavior: 'allow' }]])
})

test('a call that may be another one, or whose input may be cut, can only be refused', async () => {
  const other = { server: 'keeper', tool: 'write_word' }
  for (const [what, requests, rows, patch] of [
    ['none runs', [request('p1')], [entry(1, running('c1', {}, { status: 'completed' }))]],
    ['another tool runs', [request('p1')], [entry(1, running('c1', {}, { mcp: other }))]],
    ['two run', [request('p1')], [entry(1, running('c1')), entry(2, running('c2'))]],
    ['two are asked about', [request('p1'), request('p2')], [entry(1, running('c1'))]],
    ['it is of an earlier turn', [request('p1')], [entry(1, running('c1'), 'before')]],
    ['no turn runs', [request('p1')], [entry(1, running('c1'))], { activeTurn: null }],
    ['a subagent asks', [request('p1', { metadata: { threadId: 'child' } })], [entry(1, running('c1'))]],
    ['a string was cut', [request('p1')], [entry(1, running('c1', { deep: { text: 'a…[truncated 9 KB]' } }))]],
    ['elements may be missing', [request('p1')], [entry(1, running('c1', { deep: { names: [] } }))]],
    ['there is no input', [request('p1')], [entry(1, running('c1', null))]],
    ['the daemon shows it otherwise', [request('p1')], [entry(1, running('c1', {}, { detail: { type: 'read', filePath: '/a' } }))]],
  ] as [string, PermissionRequest[], TimelineEntry[], Partial<AgentSnapshot>?][]) {
    const { follow, answer, calls } = setup(requests, rows, patch)
    for (const shown of (await follow()).pending) {
      assert.deepEqual(shown.kind === 'permission' && [typeof shown.unclear, shown.options.map(({ kind }) => kind)], ['string', ['reject_once']], what)
    }
    await assert.rejects(answer('p1', 'p1:allow'), (error: unknown) => error instanceof ProviderFailure && error.code === 'stale', what)
    assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 0, what)
  }
})

test('an approval is not sent once another call may be meant, or the input is not the one shown', async () => {
  for (const [what, rows] of [
    ['another one runs', [entry(1, running('c1')), entry(2, running('c2', { colour: 'red' }))]],
    ['it is another one', [entry(1, running('c2'))]],
    ['its input is another', [entry(1, running('c1', { colour: 'red' }))]],
  ] as [string, TimelineEntry[]][]) {
    const { follow, answer, history, calls } = setup([request('p1')], [entry(1, running('c1'))])
    const { pending: [shown] } = await follow()
    history(rows)
    await assert.rejects(answer('p1', allowIn(shown)!), (error: unknown) => error instanceof ProviderFailure && error.code === 'stale', what)
    assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 0, what)
    // Refusing never needs to know the call.
    await answer('p1', 'p1:reject')
    assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 1, what)
  }
})

test('a call answered for is not taken for the next request, whose own call is not in the history yet', async () => {
  const { follow, answer, state } = setup([request('p1')], [entry(1, running('c1'))])
  await answer('p1', allowIn((await follow()).pending[0])!)
  state.agents[0]!.pendingPermissions = [request('p2')]
  const { pending } = await follow()
  assert.deepEqual([pending[0]?.requestId, allowIn(pending[0])], ['p2', undefined])
})

test('a reader sees the request change as calls start, and a refused call as refused', async () => {
  const { follow, answer, state, stream } = setup([], [])
  const { frames } = await follow()
  const event = (body: object, seq?: number) => ({
    type: 'agent_stream', payload: { agentId: 'agent-1', timestamp, ...seq === undefined ? {} : { seq, epoch: 'e' }, event: { provider: scripted.provider, ...body } },
  }) as never
  const call = (seq: number, item: Item) => event({ type: 'timeline', item, turnId: 'turn' }, seq)
  stream(event({ type: 'permission_requested', request: request('p1') }))
  assert.equal(allowIn(requestsIn(await shownNext(frames))[0]), undefined)
  stream(call(1, running('c1')))
  assert.equal((await shownNext(frames)).kind, 'upsert')
  assert.ok(allowIn(requestsIn(await shownNext(frames))[0]))
  stream(call(2, running('c2')))
  assert.equal((await shownNext(frames)).kind, 'upsert')
  assert.equal(allowIn(requestsIn(await shownNext(frames))[0]), undefined)
  stream(call(3, running('c2', {}, { status: 'completed' })))
  assert.equal((await shownNext(frames)).kind, 'upsert')
  assert.ok(allowIn(requestsIn(await shownNext(frames))[0]))
  Object.assign(state.agents[0]!, { pendingPermissions: [request('p1')] })
  state.pages.set('agent-1', { epoch: 'e', entries: [entry(1, running('c1'))], endSeq: 3, hasOlder: false })
  await answer('p1', 'p1:reject')
  stream(call(4, running('c1', {}, { status: 'failed', error: 'refused' })))
  stream(event({ type: 'permission_resolved', requestId: 'p1', resolution: { behavior: 'deny' } }))
  // The call first shows as failed, and once the request is gone as one the user refused.
  const outcomes: unknown[] = []
  for (let frame = await shownNext(frames); !(frame.kind === 'pending' && frame.requests.length === 0); frame = await shownNext(frames)) {
    if (frame.kind === 'upsert' && frame.row.item.kind === 'update') {
      outcomes.push('outcome' in frame.row.item.update ? frame.row.item.update.outcome : undefined)
    }
  }
  assert.deepEqual(outcomes, [undefined, 'denied'])
})
