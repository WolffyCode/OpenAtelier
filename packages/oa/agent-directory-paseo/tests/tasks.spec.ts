/** What an agent has started, beside its conversation: the list, one subagent's own rows, and stopping or putting one away. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConversationFrame, TaskId } from '@openatelier/agent-contracts/public'
import type { BackgroundItem, Subagent, SubagentPage } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { agentProvider } from '../src/provider.ts'
import { noResources } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, next, scripted, scriptedKey } from './fake-paseo.ts'

const at = (second: number) => new Date(Date.UTC(2026, 11, 22, 0, 0, second)).toISOString()
const native: NativeRef = { provider: scriptedKey, instance: brandString<InstanceId>('installation-1'), id: brandString<NativeId>('agent-1') }
const task = (id: string) => brandString<TaskId>(id)
const failsWith = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code
const scout: Subagent = {
  id: 'scout', parentSubagentId: null, title: 'Explore', description: 'Look around\n\nIn every directory.', status: 'running', createdAt: at(1), updatedAt: at(1), toolCallId: 'call-1',
}
const server: BackgroundItem = { id: 'sh1', kind: 'shell', description: null, command: 'npm run dev', startedAt: at(2), canStop: true, stopToken: 't' }

function setup({ onTestFinished }: TestContext) {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot({ status: 'running', backgroundWork: { count: 1 } })]
  paseo.state.subagents = [scout]
  paseo.state.background = [server]
  const options = { windowRows: 9, backlogLimit: 9, answerTimeoutMs: 99, resources: noResources }
  const provider = agentProvider(scripted, runtime, options, () => {})
  const controller = new AbortController()
  onTestFinished(() => { controller.abort() })
  return { ...paseo, channel: provider.channel!, signal: controller.signal }
}

/** The tasks of the first frame that has any. */
async function tasksIn(frames: AsyncIterator<ConversationFrame>) {
  for (;;) {
    const frame = await next(frames)
    const state = frame.kind === 'baseline' ? frame.page.state : frame.kind === 'state' && frame.state
    if (state && state.tasks) return state.tasks
  }
}

test('lists what the agent started, tells each call its subagent, and follows both as they change', async (context) => {
  const { channel, signal, state, announce } = setup(context)
  const call = { type: 'tool_call' as const, callId: 'call-1', name: 'Task', status: 'running' as const, error: null, detail: { type: 'sub_agent' as const, log: '' } }
  state.pages.set('agent-1', { epoch: 'e', entries: [{ item: call, turnId: 't', timestamp: at(1), seqStart: 1, seqEnd: 1 }], endSeq: 1, hasOlder: false })
  state.subagents = []
  const frames = channel.follow(native, undefined, signal)[Symbol.asyncIterator]()
  assert.deepEqual(await tasksIn(frames), [
    { id: 'command:sh1', kind: 'command', title: 'npm run dev', detail: '', status: 'running', startedAt: Date.parse(at(2)), actions: ['stop-task'] },
  ])
  state.subagents = [scout, { ...scout, id: 'deep', parentSubagentId: 'scout', status: 'canceled', createdAt: at(3), updatedAt: at(4), toolCallId: null }]
  state.background = []
  announce({ type: 'agent.provider_subagents.update', payload: { kind: 'upsert', subagent: { ...scout, parentAgentId: 'agent-1', provider: 'scripted' } } })
  assert.deepEqual(await tasksIn(frames), [
    { id: 'subagent:scout', kind: 'subagent', title: 'Look around', detail: 'Explore', status: 'running', startedAt: Date.parse(at(1)), actions: ['follow-task'] },
    {
      id: 'subagent:deep', kind: 'subagent', parentId: 'subagent:scout', title: 'Look around', detail: 'Explore', status: 'stopped',
      startedAt: Date.parse(at(3)), endedAt: Date.parse(at(4)), actions: ['follow-task', 'archive-task'],
    },
  ])
  const linked = await next(frames)
  assert.ok(linked.kind === 'upsert' && linked.row.item.kind === 'update' && 'taskId' in linked.row.item.update)
  assert.equal(linked.row.item.update.taskId, 'subagent:scout')
})

test('a subagent\'s conversation is one turn that grows and ends with it, and starts anew when an event is missing', async (context) => {
  const { channel, signal, state, announce, calls } = setup(context)
  const said = (text: string) => ({ type: 'assistant_message' as const, text, messageId: 'm' })
  const page = (rows: SubagentPage['rows'], maxSeq: number): SubagentPage => ({ epoch: 'e', rows, window: { maxSeq }, descriptor: scout })
  state.subagentPages.set('scout', page([{ item: said('Look'), timestamp: at(1), seq: 1 }], 1))
  const frames = channel.followTask!(native, task('subagent:scout'), undefined, signal)[Symbol.asyncIterator]()
  const rowsOf = (frame: ConversationFrame) => {
    if (frame.kind === 'baseline') return frame.page.rows
    return frame.kind === 'upsert' ? [frame.row] : []
  }
  const texts = (frame: ConversationFrame) => rowsOf(frame).map(row => (row.item.kind === 'update' && 'content' in row.item.update && row.item.update.content.type === 'text' ? row.item.update.content.text : undefined))
  const baseline = await next(frames)
  assert.ok(baseline.kind === 'baseline')
  assert.deepEqual([texts(baseline), baseline.page.state.turn, baseline.page.rows[0]?.turn], [['Look'], { id: 'scout' }, 'scout'])
  const grow = (seq: number, text: string, subagentId = 'scout') => {
    announce({ type: 'agent.provider_subagents.update', payload: {
      kind: 'timeline', parentAgentId: 'agent-1', subagentId, provider: 'scripted', item: said(text), timestamp: at(seq), seq, epoch: 'e',
    } })
  }
  grow(1, 'seen before')
  grow(2, 'not mine', 'another')
  grow(2, 'ing')
  assert.deepEqual(texts(await next(frames)), ['Looking'])
  announce({ type: 'agent.provider_subagents.update', payload: {
    kind: 'upsert', subagent: { ...scout, status: 'completed', updatedAt: at(4), parentAgentId: 'agent-1', provider: 'scripted' },
  } })
  assert.deepEqual(rowsOf(await next(frames)), [
    { id: 'e:scout:end', turn: 'scout', order: 2.5, startedAt: Date.parse(at(4)), endedAt: Date.parse(at(4)), item: { kind: 'turn-end', reason: 'end_turn' } },
  ])
  const ended = await next(frames)
  assert.deepEqual(ended.kind === 'state' && ended.state, { turn: null })
  state.subagentPages.set('scout', page([{ item: said('All of it'), timestamp: at(5), seq: 5 }], 5))
  grow(5, 'after a gap')
  assert.deepEqual(texts(await next(frames)), ['All of it'])
  assert.equal(calls.fetchProviderSubagentTimeline.mock.calls.length, 2)
  announce({ type: 'agent.provider_subagents.update', payload: { kind: 'remove', parentAgentId: 'agent-1', subagentId: 'scout' } })
  await assert.rejects(frames.next(), failsWith('not-found'))
})

test('a subagent that ended before it is looked at says how, and by its own clock when', async (context) => {
  const { channel, signal, state } = setup(context)
  const endOf = async (status: 'completed' | 'canceled' | 'failed') => {
    state.subagentPages.set('scout', {
      epoch: 'e', rows: [{ item: { type: 'assistant_message', text: 'Look', messageId: 'm' }, timestamp: at(1), seq: 1 }], window: { maxSeq: 1 },
      descriptor: { ...scout, status, updatedAt: at(4) },
    })
    const baseline = await next(channel.followTask!(native, task('subagent:scout'), undefined, signal)[Symbol.asyncIterator]())
    assert.ok(baseline.kind === 'baseline')
    const { startedAt, item } = baseline.page.rows.at(-1)!
    return [startedAt === Date.parse(at(4)), item.kind === 'turn-end' ? item.reason : item.kind]
  }
  assert.deepEqual([await endOf('completed'), await endOf('canceled'), await endOf('failed')], [[true, 'end_turn'], [true, 'cancelled'], [true, 'error']])
})

test('stops a command and puts a finished subagent away, and refuses what the daemon cannot do', async (context) => {
  const { channel, signal, state, calls } = setup(context)
  await channel.stopTask!(native, task('command:sh1'), signal)
  assert.deepEqual(calls.stopAgentBackgroundWork.mock.calls, [['agent-1', server]])
  await assert.rejects(channel.stopTask!(native, task('command:gone'), signal), failsWith('stale'))
  await assert.rejects(channel.stopTask!(native, task('subagent:scout'), signal), failsWith('unsupported'))
  state.background = [{ ...server, canStop: false }]
  await assert.rejects(channel.stopTask!(native, task('command:sh1'), signal), failsWith('unsupported'))
  // One that runs again is left and told of; none at all would mean every one to the daemon.
  assert.deepEqual(await channel.archiveTasks!(native, [task('subagent:scout')], signal), ['subagent:scout'])
  state.subagents = [{ ...scout, status: 'completed' }]
  assert.deepEqual(await channel.archiveTasks!(native, ['subagent:scout', 'subagent:other'].map(task), signal), [])
  assert.deepEqual(calls.archiveProviderSubagents.mock.lastCall, ['agent-1', { subagentIds: ['scout', 'other'] }])
  assert.deepEqual(await channel.archiveTasks!(native, [], signal), [])
  assert.equal(calls.archiveProviderSubagents.mock.calls.length, 2)
  await assert.rejects(channel.archiveTasks!(native, [task('command:sh1')], signal), failsWith('unsupported'))
  // The process ended between the two requests, and the daemon has no list any more.
  const [agent] = state.agents
  delete agent!.backgroundWork
  await assert.rejects(channel.stopTask!(native, task('command:sh1'), signal), failsWith('stale'))
  assert.equal((await tasksIn(channel.follow(native, undefined, signal)[Symbol.asyncIterator]())).length, 1)
})
