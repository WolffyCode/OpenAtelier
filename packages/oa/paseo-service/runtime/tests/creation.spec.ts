import { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import { expect, test, vi } from 'vitest'
import { creationChannel } from '../src/creation.ts'

const { send } = vi.hoisted(() => ({ send: vi.fn<(frame: string) => void>() }))
vi.mock('@getpaseo/client/node', () => ({ createHostTransportFactory: () => () => ({ send }) }))

async function open() {
  send.mockClear()
  const listeners = new Map<string, (message: object) => void>()
  const client = Object.assign(new DaemonClient({ clientId: 'test', url: 'ws://localhost' }), {
    on(type: string, handler: (message: object) => void) {
      listeners.set(type, handler)
      return () => listeners.delete(type)
    },
  })
  const channel = creationChannel('local', 30000)
  channel.transportFactory({ url: 'ws://localhost' })
  const lease = new AbortController()
  const handle = channel.bind(client, lease.signal)('agent', 'key')
  const listener = { error: vi.fn(), snapshot: vi.fn() }
  const emit = (type: string, payload: object) => listeners.get(type)?.({ type, payload })
  handle.subscribe(listener)
  await Promise.resolve()
  const sent = () => JSON.parse(send.mock.calls.at(-1)![0]).message
  const { requestId } = sent()
  expect(sent()).toMatchObject({ type: 'creation.subscribe.request', kind: 'agent', idempotencyKey: 'key', subscribe: true })
  const answer = () => emit('creation.subscribe.response', { requestId, subscriptionId: 'sub', error: null, snapshot: null })
  return { emit, listener, handle, answer, requestId, sent, listeners, lease }
}

test('查询被拒立即报告错误，其他请求的拒绝不会串到这里', async () => {
  const { emit, requestId, listener, handle, listeners } = await open()
  emit('rpc_error', { requestId: 'other', error: 'other' })
  expect(listener.error).not.toHaveBeenCalled()
  emit('rpc_error', { requestId, error: 'denied' })
  expect(listener.error).toHaveBeenCalledWith(new Error('denied'))
  expect(listener.snapshot).not.toHaveBeenCalled()
  await handle.release()
  expect(listeners.size).toBe(0)
})

test('取消时订阅还没到，晚到后释放并等释放回执', async () => {
  const { answer, sent, emit, requestId, listener, handle, listeners } = await open()
  const closing = handle.release()
  answer()
  await Promise.resolve()
  expect(listener.snapshot).not.toHaveBeenCalled()
  expect(sent()).toMatchObject({ type: 'subscription.release.request', subscriptionId: 'sub' })
  expect(sent().requestId).not.toBe(requestId)
  emit('subscription.release.response', { requestId, subscriptionId: 'sub' })
  expect(listeners.size).toBeGreaterThan(0)
  emit('subscription.release.response', { requestId: sent().requestId, subscriptionId: 'sub' })
  await closing
  expect(listeners.size).toBe(0)
})

test('释放请求被拒立即结束，不能等到超时', async () => {
  const { answer, handle, emit, listener, sent, listeners } = await open()
  answer()
  expect(listener.snapshot).toHaveBeenCalledWith(null)
  const closing = handle.release()
  await Promise.resolve()
  emit('rpc_error', { requestId: sent().requestId, error: 'release denied' })
  await expect(closing).rejects.toThrow('release denied')
  expect(listeners.size).toBe(0)
})

test('查回执超时不算查无记录，迟到的订阅照常释放', async () => {
  vi.useFakeTimers()
  try {
    const { listener, handle, answer, sent, emit, listeners } = await open()
    await vi.advanceTimersByTimeAsync(30000)
    expect(listener.error).toHaveBeenCalledWith(expect.objectContaining({ code: 'oa:runtime.timeout' }))
    expect(listener.snapshot).not.toHaveBeenCalled()
    await handle.release()
    answer()
    await Promise.resolve()
    expect(sent().type).toBe('subscription.release.request')
    emit('subscription.release.response', { requestId: sent().requestId, subscriptionId: 'sub' })
    expect(listeners.size).toBe(0)
  } finally { vi.useRealTimers() }
})
