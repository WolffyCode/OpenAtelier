/** Which notices also go to the system, taking them back, and kinds turned off. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { noticeModel } from './support/notice-fixtures.client.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const reply = (id: string) => ({ id, kind: 'chat.replied', title: '修登录被踢出', about: { sessionId: id } })
const approval = (id: string) => ({ id, kind: 'chat.approval', title: '修登录被踢出', summary: 'npm install jose', about: { sessionId: id } })
const keysShown = ({ outside }: ReturnType<typeof noticeModel>) => outside.show.mock.calls.map(([notice]) => notice.key)

it('sends the ones needing the user, saying what happened, and the news only when it is wanted too', () => {
  const fixture = noticeModel()
  fixture.chat.post(reply('r1'))
  fixture.chat.post(approval('a1'))
  expect(fixture.outside.show.mock.calls).toEqual([[{ key: 'chat/a1', title: '修登录被踢出', body: '等你批准：npm install jose' }]])
  fixture.outside.mode = 'all'
  fixture.chat.post(reply('r2'))
  fixture.chat.post({ id: 'q', kind: 'chat.synced', title: 'x' })
  fixture.outside.mode = 'off'
  fixture.chat.post(approval('a2'))
  expect(keysShown(fixture)).toEqual(['chat/a1', 'chat/r2'])
  expect(fixture.outside.show.mock.lastCall?.[0].body).toBe('回了话')
})

it('sends nothing twice, and under do not disturb only what needs the user', () => {
  const fixture = noticeModel()
  fixture.outside.mode = 'all'
  fixture.model.setDoNotDisturb(true)
  fixture.chat.post(reply('r1'))
  fixture.chat.post(approval('a1'))
  fixture.chat.post(approval('a1'))
  expect(keysShown(fixture)).toEqual(['chat/a1'])
})

it('takes one back once it is dealt with, read or withdrawn', () => {
  const { chat, model, outside } = noticeModel()
  for (const id of ['a1', 'a2', 'a3']) chat.post(approval(id))
  expect(outside.close).not.toHaveBeenCalled()
  chat.resolve('a1')
  chat.withdraw('a2')
  const [waiting] = model.notices.getSnapshot().filter(notice => notice.key === 'chat/a3')
  if (waiting !== undefined) model.markRead(waiting.key)
  expect(outside.close.mock.calls).toEqual([['chat/a1'], ['chat/a2'], ['chat/a3']])
})

it('only records the news of a kind turned off, and keeps telling what needs the user', () => {
  const { chat, model, muted, outside } = noticeModel()
  outside.mode = 'all'
  muted.add('chat.replied').add('chat.approval')
  chat.post(reply('r1'))
  expect(model.notices.getSnapshot()).toMatchObject([{ key: 'chat/r1', level: 'quiet', isRead: true }])
  expect(model.unread.getSnapshot().count).toBe(0)
  expect(model.rolling.getSnapshot()).toBeUndefined()
  expect(outside.show).not.toHaveBeenCalled()
  chat.post(approval('a1'))
  expect(model.unread.getSnapshot()).toEqual({ count: 1, hasAction: true })
  expect(model.rolling.getSnapshot()?.level).toBe('action')
})
