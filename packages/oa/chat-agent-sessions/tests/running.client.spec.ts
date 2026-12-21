// @vitest-environment jsdom
/** A conversation going on: other settings, messages that wait, and replies the user has not seen. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConfigOption, MessageId, SupplierId } from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, vi } from 'vitest'
import { AgentDeliveries } from '../src/client/directory/deliveries.ts'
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

it('takes a waiting message back, sends it now, and keeps the text of a changed one that could not be sent', async () => {
  const { ctx, conversation } = scopeWith({})
  const deliveries = new AgentDeliveries(ctx, () => ref, translate, trusting)
  const queue = new AgentQueue(ctx, () => ref, deliveries, translate, trusting)
  await queue.update(entryOf(['steer']), sessionId, waiting, { kind: 'steer' })
  expect(conversation.promote).toHaveBeenLastCalledWith(ref, waiting, 'steer')
  await queue.update(entryOf(['queue']), sessionId, waiting, { kind: 'steer' })
  expect(conversation.promote).toHaveBeenLastCalledWith(ref, waiting, 'interrupt')
  await queue.update(entryOf(['queue']), sessionId, waiting, { kind: 'remove' })
  expect(conversation.withdraw).toHaveBeenCalledWith(ref, waiting)
  expect(conversation.send).not.toHaveBeenCalled()
  conversation.send.mockReturnValueOnce(refused('oa/login-required'))
  await queue.update(entryOf(['queue']), sessionId, waiting, { kind: 'edit', content: [{ type: 'text', text: 'changed' }] })
  expect(conversation.send.mock.lastCall?.[1]).toMatchObject({ prompt: [{ type: 'text', text: 'changed' }], whenBusy: 'queue' })
  expect(deliveries.current.getSnapshot().get(sessionId)).toEqual({ lost: 'changed' })
  conversation.withdraw.mockReturnValueOnce(refused('oa/stale') as never)
  await expect(queue.update(entryOf(['queue']), sessionId, waiting, { kind: 'remove' })).rejects.toThrow()
})

it('takes the same words from the composer for another message than a changed one still on its way', async () => {
  const { ctx, conversation } = scopeWith({})
  const deliveries = new AgentDeliveries(ctx, () => ref, translate, trusting)
  const queue = new AgentQueue(ctx, () => ref, deliveries, translate, trusting)
  const onItsWay = Promise.withResolvers<unknown>()
  const receipt = { messageId: 'm2', status: 'accepted' }
  conversation.send.mockReturnValueOnce(onItsWay.promise).mockReturnValue(succeeded(receipt))
  const changed = queue.update(entryOf(['queue']), sessionId, waiting, { kind: 'edit', content: [{ type: 'text', text: 'go on' }] })
  await vi.waitFor(() => { expect(conversation.send).toHaveBeenCalledOnce() })
  const written = deliveries.send(sessionId, 'r2', { text: 'go on', whenBusy: 'queue' }, undefined)
  onItsWay.resolve(await succeeded({ messageId: 'm1', status: 'unknown' }))
  conversation.reconcile.mockReturnValueOnce(succeeded('unknown')).mockReturnValueOnce(succeeded('accepted'))
  await changed
  expect(await written).toMatchObject({ ok: true })
  const ids = conversation.send.mock.calls.map(([, input]) => (input as { operationId: string }).operationId)
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe('r2')
  expect(ids[0]).not.toBe('r2')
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
