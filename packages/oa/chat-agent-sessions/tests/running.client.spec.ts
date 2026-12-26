// @vitest-environment jsdom
/** A conversation going on: other settings, messages that wait, and replies the user has not seen. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type { ConfigOption, MessageId, SupplierId } from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, vi } from 'vitest'
import { aboutOf, AgentQueue, inboxOf, whenBusyOf } from '../src/client/directory/queue.ts'
import { AgentReading } from '../src/client/directory/reading.ts'
import { AgentStates } from '../src/client/directory/states.ts'
import { entryOf, ref, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const select = (id: string, category: ConfigOption['category'], currentValue: string): ConfigOption =>
  ({ id, name: id, description: '', category, type: 'select', currentValue, options: [] }) as ConfigOption
const { agentId } = entryOf([])
const waiting = brandString<MessageId>('m1')

beforeEach(() => { localStorage.clear() })

it('changes only what differs, the model before the strength that depends on it', async () => {
  const { ctx, conversation } = scopeWith({})
  const states = new AgentStates(ctx, () => ref, translate)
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
  expect(whenBusyOf(entryOf(['steer']), 'queue')).toBe('steer')
  expect(whenBusyOf(entryOf(['queue']), 'interrupt')).toBe('queue')
  expect(whenBusyOf(entryOf(['send']), 'steer')).toBeUndefined()
  expect(inboxOf([{ messageId: waiting, prompt: [{ type: 'text', text: 'later' }], queuedAt: 1 }], () => undefined)['next-turn']).toEqual([
    { id: 'm1', role: 'user', content: [{ type: 'text', text: 'later' }], source: { kind: 'user' } },
  ])
})

it('takes a waiting message back and sends one now, and says when it had left', async () => {
  const { ctx, conversation } = scopeWith({})
  const queue = new AgentQueue(ctx, () => ref, translate)
  const item = brandString<StripItemId>('m1')
  const message = { messageId: waiting, prompt: [{ type: 'text', text: 'later' }], queuedAt: 1 }
  conversation.withdraw.mockReturnValueOnce(succeeded(message))
  conversation.promote.mockReturnValueOnce(succeeded([]))
  expect(await queue.withdraw(sessionId, item)).toEqual(message)
  await queue.promote(sessionId, item, 'interrupt')
  expect(conversation.withdraw.mock.calls).toEqual([[ref, 'm1']])
  expect(conversation.promote.mock.calls).toEqual([[ref, 'm1', 'interrupt']])
  conversation.withdraw.mockReturnValueOnce(refused('oa/stale'))
  await expect(queue.withdraw(sessionId, item)).rejects.toMatchObject({ code: 'session/queue-item-not-found' })
  conversation.promote.mockReturnValueOnce(refused('oa/offline'))
  await expect(queue.promote(sessionId, item, 'steer')).rejects.toThrow('cannot be reached')
})

it('says of a waiting message where it takes the conversation or who it is from', () => {
  const message = { messageId: waiting, prompt: [], queuedAt: 1 }
  const say = (more: object) => aboutOf({ ...message, ...more }, to => `<${to.agentId}>`, translate)
  expect(say({})).toBeUndefined()
  expect(say({ to: { agentId } })).toBe('Moves to <agent>')
  expect(say({ from: { kind: 'agent', event: 'finished', title: 'Tests' } })).toBe('From “Tests”')
  expect(say({ from: { kind: 'change-request', url: 'https://example.com/1' } })).toBe('From a pull request')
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
