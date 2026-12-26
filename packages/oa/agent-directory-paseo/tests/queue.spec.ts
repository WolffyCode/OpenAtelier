/** What waits for an agent is read from the daemon as it is, and only the daemon says what became of it. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { AgentId, MessageId } from '@openatelier/agent-contracts/public'
import { type PaseoAgent, providerKey } from '../src/agent.ts'
import type { QueuedItem } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { Guard } from '../src/leases.ts'
import { PaseoQueue } from '../src/queue.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, scripted } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const signal = new AbortController().signal
const other: PaseoAgent = { ...scripted, id: brandString<AgentId>('other'), provider: 'other', label: 'Other' }
const native: NativeRef = { provider: providerKey(scripted), instance, id: brandString<NativeId>('agent-1') }
const at = '2026-12-15T00:00:00.000Z'
const waiting = (id: string, more: Partial<QueuedItem> = {}): QueuedItem => (
  { id, seq: 1, enqueuedAt: at, text: `words of ${id}`, sender: { kind: 'user' }, held: false, state: 'queued', ...more }
)
const failsAs = (code: string) => (error: unknown) => error instanceof ProviderFailure && error.code === code

function setup() {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const agent = agentSnapshot({ metadata: { 'oa.queued.moves': { provider: 'other', supplierId: 'relay', modeId: 'default' } } })
  paseo.state.agents = [agent]
  return { ...paseo, runtime, agent, queue: new PaseoQueue(runtime, instance, scripted, [scripted, other]) }
}

test('it is shown with who sent each, where it takes the conversation and its pictures, and says when it could not be read', async () => {
  const { state, queue, runtime } = setup()
  const picture = { type: 'uploaded_file', id: 'u', fileName: 'a.png', mimeType: 'image/png', size: 3, path: '/uploads/a.png', role: 'image' } as const
  state.queue.items = [
    waiting('moves', { attachments: [picture], providerSwitch: { provider: 'other', model: 'far', modeId: 'default', thinkingOptionId: 'low' }, state: 'dispatching' }),
    waiting('told', { sender: { kind: 'agent_notification', agentId: 'agent-2', title: 'Helper', event: 'permission-required' } }),
    waiting('far', { sender: { kind: 'agent_message', agentId: 'agent-2', serverId: 'another', title: 'Far' } }),
    waiting('checked', { sender: { kind: 'change_request_update', url: 'https://host.invalid/1' } }),
  ]
  const lease = await runtime.acquire(signal)
  let changes = 0
  const view = queue.watch(new Guard(lease, signal), 'agent-1', () => { changes++ })
  const { queue: shown, queueHeld, isQueueStale } = await view.read()
  assert.deepEqual([queueHeld, isQueueStale], [false, false])
  assert.partialDeepStrictEqual(shown?.[0], {
    messageId: 'moves', isSending: true, queuedAt: Date.parse(at), to: { agentId: 'other', supplierId: 'relay', modelId: 'far', modeId: 'default', strengthId: 'low' },
    prompt: [{ type: 'text', text: 'words of moves' }, { type: 'resource_link', uri: 'file:///uploads/a.png', mimeType: 'image/png' }],
  })
  assert.deepEqual(shown?.map(({ from }) => from), [
    undefined, { kind: 'agent', event: 'needs-user', title: 'Helper', sender: 'agent-2' }, { kind: 'agent', event: 'message', title: 'Far' },
    { kind: 'change-request', url: 'https://host.invalid/1' },
  ])
  Object.assign(state.queue, { held: true, isFailing: true })
  state.queue.listeners.forEach((tell) => { tell() })
  assert.equal(changes, 1)
  assert.partialDeepStrictEqual(await view.read(), { queueHeld: true, isQueueStale: true })
  view.leave()
  assert.equal(state.queue.listeners.size, 0)
})

test('one taken back is what the daemon gave, with its plan gone, and one that is gone or was not answered for is not', async () => {
  const { state, queue, agent, calls } = setup()
  const id = brandString<MessageId>('moves')
  state.queue.items = [waiting('moves', { providerSwitch: { provider: 'other' } })]
  const taken = await queue.withdraw(native, id, signal)
  assert.deepEqual([taken.prompt, taken.to], [[{ type: 'text', text: 'words of moves' }], { agentId: 'other', supplierId: 'relay' }])
  assert.deepEqual(agent.metadata, {})
  await assert.rejects(queue.withdraw(native, id, signal), failsAs('stale'))
  await assert.rejects(queue.promote(native, id, 'steer', signal), failsAs('stale'))
  calls.withdrawAgentQueueItem.mockRejectedValueOnce(new Error('Connection lost'))
  await assert.rejects(queue.withdraw(native, id, signal), failsAs('unknown-result'))
})

test('one sent now goes the way it is asked, and a turn stopped meanwhile took none', async () => {
  const { state, queue, calls } = setup()
  const id = brandString<MessageId>('one')
  state.queue.items = [waiting('one')]
  assert.deepEqual(await queue.promote(native, id, 'interrupt', signal), ['one'])
  assert.deepEqual(calls.promoteAgentQueueItem.mock.lastCall, ['agent-1', 'one', 'interrupt'])
  calls.promoteAgentQueueItem.mockResolvedValueOnce({ promoted: true, dispatchedIds: [] })
  assert.deepEqual(await queue.promote(native, id, 'steer', signal), [])
})
