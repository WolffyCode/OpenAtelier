// @vitest-environment jsdom
/** A conversation going on: other settings, messages that wait, and replies the user has not seen. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type { ConfigOption, MessageId, SupplierId } from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, vi } from 'vitest'
import { AgentQueue, inboxOf, whenBusyOf } from '../src/client/directory/queue.ts'
import { AgentReading } from '../src/client/directory/reading.ts'
import { AgentStates } from '../src/client/directory/states.ts'
import { entryOf, ref, refused, scopeWith, sessionId, succeeded, translate, trusting } from './support/directory.client.ts'

const select = (id: string, category: ConfigOption['category'], currentValue: string): ConfigOption =>
  ({ id, name: id, description: '', category, type: 'select', currentValue, options: [] }) as ConfigOption
const { agentId } = entryOf([])
const waiting = brandString<MessageId>('m1')

beforeEach(() => { localStorage.clear() })

it('changes only what differs, the model before the strength that depends on it', async () => {
  const { ctx, conversation } = scopeWith({})
  const states = new AgentStates(ctx, () => ref, translate, trusting)
  states.set(sessionId, { config: [select('mode', 'mode', 'ask'), select('model', 'model', 'small'), select('think', 'thought_level', 'low')] })
  const after = [select('mode', 'mode', 'ask'), select('model', 'model', 'large'), select('think', 'thought_level', 'medium')]
  conversation.configure.mockReturnValueOnce(succeeded(after)).mockReturnValueOnce(succeeded(after))
  await states.configure(sessionId, { agentId, supplierId: brandString<SupplierId>('own'), modelId: 'large', strengthId: 'high', modeId: 'ask' })
  expect(conversation.configure.mock.calls).toEqual([
    [ref, { configId: 'model', value: 'large' }], [ref, { configId: 'think', value: 'high' }],
  ])
  states.merge(sessionId, { turn: null })
  expect(states.current.getSnapshot().get(sessionId)).toEqual({ config: after, turn: null })
  conversation.configure.mockReturnValueOnce(refused('oa/offline'))
  await expect(states.configure(sessionId, { agentId, modelId: 'small' })).rejects.toThrow('cannot be reached')
})

it('asks for the nearest thing the agent offers while a turn runs', () => {
  expect(whenBusyOf(entryOf(['steer', 'queue']), 'steer')).toBe('steer')
  expect(whenBusyOf(entryOf(['queue']), 'steer')).toBe('queue')
  expect(whenBusyOf(entryOf(['steer', 'queue']), 'queue')).toBe('queue')
  expect(whenBusyOf(entryOf(['send']), 'steer')).toBeUndefined()
  expect(inboxOf([{ messageId: waiting, prompt: [{ type: 'text', text: 'later' }], queuedAt: 1 }], () => undefined)['next-turn']).toEqual([
    { id: 'm1', role: 'user', content: [{ type: 'text', text: 'later' }], source: { kind: 'user' } },
  ])
})

it('takes a waiting message back, sends it now or moves it in the order the user saw', async () => {
  const { ctx, conversation } = scopeWith({})
  const rows = ['m1', 'm2'].map(id => ({ messageId: brandString<MessageId>(id), prompt: [], queuedAt: 1 }))
  const queue = new AgentQueue(ctx, () => ref, () => ({ queue: rows, queueRevision: 7 }), translate, trusting)
  const [first, second] = ['m1', 'm2'].map(id => brandString<StripItemId>(id)) as [StripItemId, StripItemId]
  await queue.update(sessionId, first, { kind: 'steer' })
  await queue.update(sessionId, first, { kind: 'remove' })
  await queue.update(sessionId, second, { kind: 'move', order: [first, second], to: 0 })
  expect(conversation.changeQueue.mock.calls).toEqual([
    [ref, { messageId: 'm1', kind: 'steer' }], [ref, { messageId: 'm1', kind: 'remove' }],
    [ref, { messageId: 'm2', kind: 'move', to: 0, revision: 7 }],
  ])
  // Another order than the one on screen, and a message that is being sent: the strip hears the same as from DSH.
  await expect(queue.update(sessionId, second, { kind: 'move', order: [second, first], to: 0 })).rejects.toMatchObject({ code: 'session/queue-item-not-found' })
  expect(conversation.changeQueue).toHaveBeenCalledTimes(3)
  conversation.changeQueue.mockReturnValueOnce(refused('oa/stale'))
  await expect(queue.update(sessionId, first, { kind: 'remove' })).rejects.toMatchObject({ code: 'session/queue-item-not-found' })
  conversation.changeQueue.mockReturnValueOnce(refused('oa/offline'))
  await expect(queue.update(sessionId, first, { kind: 'remove' })).rejects.toThrow('cannot be reached')
})

it('says which waiting messages the agent is being given, and which it never answered for', () => {
  const row = (id: string, state = {}) => ({ messageId: brandString<MessageId>(id), prompt: [], queuedAt: 1, ...state })
  expect(inboxOf([row('a', { isSending: true }), row('b', { isUnclear: true }), row('c')], () => undefined).handedOver).toEqual({ a: 'sending', b: 'unclear' })
  expect(inboxOf([row('c')], () => undefined)).not.toHaveProperty('handedOver')
})

it('tells of unread replies and has the directory know once', async () => {
  const { ctx, index } = scopeWith({})
  const reading = new AgentReading(ctx, () => ref)
  const list = (unread: boolean) => { reading.update(new Map([[sessionId, entryOf([], { unread, status: 'error' })]])) }
  list(true)
  expect([...reading.unread.getSnapshot()]).toEqual([[sessionId, { failed: true }]])
  reading.acknowledge(sessionId)
  reading.acknowledge(sessionId)
  expect(index.markRead).toHaveBeenCalledExactlyOnceWith(ref)
  list(false)
  expect(reading.unread.getSnapshot().size).toBe(0)
  list(true)
  index.markRead.mockReturnValueOnce(refused('oa/offline') as never)
  reading.acknowledge(sessionId)
  await vi.waitFor(() => {
    reading.acknowledge(sessionId)
    expect(index.markRead).toHaveBeenCalledTimes(3)
  })
})
