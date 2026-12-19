/** How much keeping the notices writes to the device under a steady trickle (审查 4.2 后续: 500 kept + one every 2 seconds). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MAX_KEPT } from '../src/client/kept.ts'
import { memoryStorage, noticeModel } from './support/notice-fixtures.client.ts'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 18, 9, 0))
})
afterEach(() => { vi.useRealTimers() })

const EVERY_MS = 2000
const FOR_MS = 11 * 60 * 1000
const ARRIVALS = FOR_MS / EVERY_MS
/** The whole list under one key wrote 51,300,345 characters here (the tester's desktop: 317 writes, 44.9MB). */
const WRITTEN_CHARS_MAX = 200_000
/** A written value is one notice, never the list. */
const ONE_NOTICE_CHARS_MAX = 1000

const reply = (index: number) => ({
  id: `n${String(index)}`, kind: 'chat.replied', title: '登录接口重构', event: '回了话',
  summary: 'touchSession() 加好了，12 个测试全过；refresh 接口也续期了，顺手把过期时间改成可配的',
  about: { sessionId: `s${String(index % 7)}` }, groupKey: `g${String(index)}`,
})

it('writes only the notice that came and takes away the one it pushed out, when one comes every 2 seconds on top of 500 kept', () => {
  const storage = memoryStorage()
  const { chat, model } = noticeModel(storage)
  for (let index = 0; index < MAX_KEPT; index += 1) chat.post(reply(index))
  vi.advanceTimersByTime(EVERY_MS)
  const setItem = vi.spyOn(storage, 'setItem')
  const removeItem = vi.spyOn(storage, 'removeItem')
  for (let index = MAX_KEPT; index < MAX_KEPT + ARRIVALS; index += 1) {
    chat.post(reply(index))
    vi.advanceTimersByTime(EVERY_MS)
  }
  model.dispose()
  const sizes = setItem.mock.calls.map(([, value]) => value.length)
  expect(sizes).toHaveLength(ARRIVALS)
  expect(Math.max(...sizes)).toBeLessThan(ONE_NOTICE_CHARS_MAX)
  expect(sizes.reduce((total, size) => total + size, 0)).toBeLessThan(WRITTEN_CHARS_MAX)
  expect(removeItem).toHaveBeenCalledTimes(ARRIVALS)
  expect(model.notices.getSnapshot()).toHaveLength(MAX_KEPT)
})
