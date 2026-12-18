// @vitest-environment jsdom
/** The notice center (S11 2.7): groups, filters, reading and clearing, do not disturb, the undo bar and closing. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClearedNotices, NoticeView, UnreadCount } from '../src/contract.ts'
import { centerPanelStore } from '../src/client/ui/center-panel.ts'
import { zh } from '../src/client/ui/locales.ts'
import { NoticeCenter } from '../src/client/ui/NoticeCenter.tsx'
import { hookOf } from './support/hooks.ts'
import { approval, noticeView, NOW, PURPLE_CANVAS } from './support/notice-views.ts'

type Key = keyof typeof zh
/** The Chinese copy with its placeholders filled, as the host's `t` does. */
const t = (key: Key, values: Record<string, unknown> = {}) => zh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function center(list: readonly NoticeView[], options: { readonly isDoNotDisturb?: boolean; readonly cleared?: ClearedNotices } = {}) {
  const panel = centerPanelStore()
  const notices = createSnapshotStore(list)
  const unread = createSnapshotStore<UnreadCount>({ count: list.filter(notice => !notice.isRead).length, hasAction: false })
  const doNotDisturb = createSnapshotStore(options.isDoNotDisturb ?? false)
  const calls = {
    markRead: vi.fn(), markAllRead: vi.fn(), clear: vi.fn(), runAction: vi.fn(), open: vi.fn(),
    setDoNotDisturb: vi.fn((isOn: boolean) => { doNotDisturb.set(isOn) }),
    clearRead: vi.fn(() => options.cleared ?? { count: 0, undo: () => {} }),
  }
  const bell = document.createElement('button')
  document.body.append(bell)
  render(<NoticeCenter
    t={t as never}
    close={panel.close}
    {...calls}
    useNotices={hookOf(notices)}
    useUnread={hookOf(unread)}
    useDoNotDisturb={hookOf(doNotDisturb)}
    useCenterPanel={hookOf(panel.store)}
  />)
  act(() => { panel.toggle(bell) })
  return { panel, calls, bell }
}

const rowOf = (title: string) => {
  const row = screen.getByText(title).closest('[data-oa-notice-row]')
  if (!(row instanceof HTMLElement)) throw new Error(`no row ${title}`)
  return row
}

it('draws nothing while closed, and off the bell in the shell panel once open', () => {
  const { panel } = center([noticeView('修登录被踢出')])
  const section = screen.getByRole('region', { name: '通知' })
  expect(section.hasAttribute('data-oa-bar-panel')).toBe(true)
  expect(within(section).getByText('1 条未读')).toBeTruthy()
  act(() => { panel.close() })
  expect(screen.queryByRole('region', { name: '通知' })).toBeNull()
})

it('groups the notices and writes each row: title, what happened, time, summary and where it came from', () => {
  center([
    approval('localhost:5173', { summary: 'pnpm build && pnpm preview' }),
    noticeView('修登录被踢出', { summary: '12 个测试全过', canvas: PURPLE_CANVAS, sourceKindName: '对话', cardCount: 2, time: NOW - 2 * 60_000 }),
    noticeView('升级 Redis 客户端', { time: new Date(2026, 11, 15, 9).getTime(), isRead: true }),
  ])
  const groups = screen.getAllByRole('group').map(group => group.getAttribute('aria-label'))
  expect(groups).toEqual(['要你处理', '今天', '更早'])
  expect(screen.getByText('处理完才会收走')).toBeTruthy()
  const reply = rowOf('修登录被踢出')
  expect(reply.dataset.tone).toBe('primary')
  expect(within(reply).getByText('回了话')).toBeTruthy()
  expect(within(reply).getByText('2 分钟前')).toBeTruthy()
  expect(within(reply).getByText('12 个测试全过')).toBeTruthy()
  expect(within(reply).getByText('登录重构')).toBeTruthy()
  expect(within(reply).getByText('对话')).toBeTruthy()
  expect(within(reply).getByLabelText('开在 2 张卡里').textContent).toBe('2')
  expect(within(rowOf('升级 Redis 客户端')).getByText('昨天')).toBeTruthy()
  expect(rowOf('升级 Redis 客户端').hasAttribute('data-read')).toBe(true)
  expect(rowOf('localhost:5173').hasAttribute('data-waiting')).toBe(true)
})

it('filters with the chips and their counts', () => {
  center([approval('a'), noticeView('b'), noticeView('c', { isRead: true })])
  const chip = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
  expect(chip('全部').textContent).toBe('全部3')
  expect(chip('全部').getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(chip('要你处理'))
  expect(screen.queryByText('b')).toBeNull()
  expect(screen.getByText('a')).toBeTruthy()
  fireEvent.click(chip('未读'))
  expect(screen.getByText('b')).toBeTruthy()
  expect(screen.queryByText('c')).toBeNull()
})

it('marks read and clears a row from its own buttons without opening it; what waits for the user cannot be cleared', () => {
  const { calls } = center([approval('a'), noticeView('b')])
  fireEvent.click(within(rowOf('b')).getByRole('button', { name: '标为已读' }))
  fireEvent.click(within(rowOf('b')).getByRole('button', { name: '清掉' }))
  expect(calls.markRead).toHaveBeenCalledWith(rowOf('b').dataset.oaNoticeRow)
  expect(calls.clear).toHaveBeenCalledWith(rowOf('b').dataset.oaNoticeRow)
  expect(calls.open).not.toHaveBeenCalled()
  expect(within(rowOf('a')).queryByRole('button', { name: '清掉' })).toBeNull()
  fireEvent.click(within(rowOf('a')).getByRole('button', { name: '允许一次' }))
  expect(calls.runAction).toHaveBeenCalledWith(rowOf('a').dataset.oaNoticeRow, 'allow')
  expect(calls.open).not.toHaveBeenCalled()
  fireEvent.click(rowOf('b'))
  expect(calls.open).toHaveBeenCalledWith(rowOf('b').dataset.oaNoticeRow, rowOf('b'))
})

it('clears the read ones with an undo bar for 5 seconds', () => {
  const undo = vi.fn()
  const { calls } = center([noticeView('a', { isRead: true })], { cleared: { count: 4, undo } })
  fireEvent.click(screen.getByRole('button', { name: '清掉已读' }))
  expect(calls.clearRead).toHaveBeenCalled()
  expect(screen.getByRole('status').textContent).toContain('已清掉 4 条读过的')
  fireEvent.click(screen.getByRole('button', { name: '撤销' }))
  expect(undo).toHaveBeenCalled()
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '清掉已读' }))
  act(() => { vi.advanceTimersByTime(5000) })
  expect(screen.queryByRole('status')).toBeNull()
})

it('says what do not disturb does while it is on, and turns it off from there or the switch', () => {
  const { calls } = center([noticeView('a')], { isDoNotDisturb: true })
  expect(screen.getByRole('note').textContent).toContain('只有要你处理的会滚出来')
  expect(screen.getByRole('switch', { name: '勿扰' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: '关掉' }))
  expect(calls.setDoNotDisturb).toHaveBeenCalledWith(false)
  expect(screen.queryByRole('note')).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: '勿扰' }))
  expect(calls.setDoNotDisturb).toHaveBeenLastCalledWith(true)
})

it('greys turning notices off by kind, which the settings make later', () => {
  center([noticeView('a')])
  expect(screen.getByRole('button', { name: '按种类关提醒' }).getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByRole('button', { name: '按种类关提醒…' }).getAttribute('aria-disabled')).toBe('true')
})

it('says there is nothing new when empty', () => {
  center([])
  expect(screen.getByText('没有新通知')).toBeTruthy()
  expect(screen.queryAllByRole('group')).toEqual([])
})

it('closes on Esc and gives the focus back to the bell', () => {
  const { panel, bell } = center([noticeView('a')])
  fireEvent.keyDown(screen.getByRole('region', { name: '通知' }), { key: 'Escape' })
  expect(panel.store.getSnapshot()).toEqual({ isOpen: false })
  expect(document.activeElement).toBe(bell)
})
