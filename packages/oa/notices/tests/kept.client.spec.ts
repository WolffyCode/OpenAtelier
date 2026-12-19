/** Which notices are kept on this device (S11 2.4 第 4 条) and what survives a restart. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { NoticeKey, NoticeLevel } from '../src/contract.ts'
import { KEEP_READ_MS, KEPT_WRITE_DELAY_MS, KeptNotices, keptByRules, MAX_KEPT, type NoticeRecord } from '../src/client/kept.ts'
import { memoryStorage } from './support/notice-fixtures.client.ts'

const NOW = new Date(2026, 11, 18, 9, 0).getTime()

function record(id: string, level: NoticeLevel, extra: Partial<NoticeRecord> = {}): NoticeRecord {
  return {
    key: `chat/${id}` as NoticeKey, pluginId: 'chat', hostId: brandString<HostId>('local'),
    post: { id, kind: 'chat.replied', title: id }, level, time: NOW, isRead: false, isFromApp: false, ...extra,
  }
}

it('clears read news 7 days after it came, never a request or something unread', () => {
  const old = NOW - KEEP_READ_MS
  const records = [
    record('read', 'info', { isRead: true, time: old }),
    record('quiet', 'quiet', { isRead: true, time: old }),
    record('unread', 'info', { time: old }),
    record('asked', 'action', { isRead: true, time: old }),
    record('fresh', 'info', { isRead: true, time: old + 1 }),
  ]
  expect(keptByRules(records, NOW).map(kept => kept.post.id)).toEqual(['unread', 'asked', 'fresh'])
})

it('keeps at most 500, dropping the earliest read ones first, then the earliest of the rest, never a waiting request', () => {
  const unread = Array.from({ length: MAX_KEPT }, (_, index) => record(`u${String(index)}`, 'info', { time: NOW + index }))
  const records = [
    record('waiting', 'action', { time: NOW - 10 }),
    record('read-late', 'info', { isRead: true, time: NOW + 1000 }),
    record('read-early', 'info', { isRead: true, time: NOW - 5 }),
    ...unread,
  ]
  const kept = keptByRules(records, NOW).map(notice => notice.post.id)
  expect(kept).toHaveLength(MAX_KEPT)
  expect(kept).toContain('waiting')
  expect(kept).not.toContain('read-early')
  expect(kept).not.toContain('read-late')
  expect(kept).not.toContain('u0')
  expect(kept).toContain('u1')
})

it('keeps everything but a waiting request across a restart, one storage key each, leaving out and then taking away an unreadable one', () => {
  const storage = memoryStorage()
  const resolved = record('resolved', 'action', { resolvedAt: NOW, outcome: '已允许一次' })
  const kept = new KeptNotices(storage)
  kept.write([record('waiting', 'action'), record('news', 'info', { time: NOW + 1 }), resolved])
  kept.flush()
  expect([...storage.values.keys()].toSorted()).toEqual(['openatelier.notices.kept/chat/news', 'openatelier.notices.kept/chat/resolved'])
  storage.setItem('openatelier.notices.kept/chat/shape', '{"key":1}')
  storage.setItem('openatelier.notices.kept/chat/broken', '{')
  storage.setItem('openatelier.notices.kept/chat/moved', JSON.stringify(record('elsewhere', 'info')))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => { warn.mockRestore() })
  const reread = new KeptNotices(storage)
  const read = reread.read()
  // The earliest first, whatever order the device lists them in.
  expect(read.map(notice => notice.post.id)).toEqual(['resolved', 'news'])
  expect(warn).toHaveBeenCalledTimes(3)
  reread.write(read)
  reread.flush()
  expect([...storage.values.keys()].toSorted()).toEqual(['openatelier.notices.kept/chat/news', 'openatelier.notices.kept/chat/resolved'])
})

it('writes a burst of changes a moment after the last, only the notices new or changed, and takes away the ones gone (审查 4.2)', () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const storage = memoryStorage()
  const setItem = vi.spyOn(storage, 'setItem')
  const removeItem = vi.spyOn(storage, 'removeItem')
  const kept = new KeptNotices(storage)
  const records: NoticeRecord[] = []
  for (let index = 0; index < 50; index += 1) {
    records.push(record(`n${String(index)}`, 'info'))
    kept.write([...records])
  }
  vi.advanceTimersByTime(KEPT_WRITE_DELAY_MS - 1)
  expect(setItem).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(setItem).toHaveBeenCalledTimes(50)
  expect(new KeptNotices(storage).read()).toHaveLength(50)
  kept.write([...records])
  vi.advanceTimersByTime(KEPT_WRITE_DELAY_MS)
  expect(setItem).toHaveBeenCalledTimes(50)
  const reread = new KeptNotices(storage)
  reread.write(reread.read())
  vi.advanceTimersByTime(KEPT_WRITE_DELAY_MS)
  expect(setItem).toHaveBeenCalledTimes(50)
  // One read and one more: those two are written, and the first one, gone, is taken away.
  setItem.mockClear()
  const [first, second, ...rest] = records
  if (first === undefined || second === undefined) throw new Error('no records')
  kept.write([{ ...second, isRead: true }, ...rest, record('last', 'info')])
  kept.flush()
  expect(setItem.mock.calls.map(([key]) => key)).toEqual(['openatelier.notices.kept/chat/n1', 'openatelier.notices.kept/chat/last'])
  expect(removeItem.mock.calls.map(([key]) => key)).toEqual(['openatelier.notices.kept/chat/n0'])
})
