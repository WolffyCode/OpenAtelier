// @vitest-environment jsdom
/** The bell on the bars and the line rolling out of it (S11 2.1, 2.8). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { NoticeRoll, UnreadCount } from '../src/contract.ts'
import { Bell } from '../src/client/ui/Bell.tsx'
import { centerPanelStore } from '../src/client/ui/center-panel.ts'
import { zh } from '../src/client/ui/locales.ts'
import { hookOf } from './support/hooks.client.ts'
import { approval, noticeView } from './support/notice-views.client.ts'

type Key = keyof typeof zh
const t = (key: Key, values: Record<string, unknown> = {}) => zh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function bell(edge: 'top' | 'left' = 'top') {
  const panel = centerPanelStore()
  const unread = createSnapshotStore<UnreadCount>({ count: 0, hasAction: false })
  const rolling = createSnapshotStore<NoticeRoll | undefined>(undefined)
  const calls = { openRoll: vi.fn(), runAction: vi.fn(), holdRoll: vi.fn() }
  render(<Bell
    edge={edge}
    segment='start'
    t={t as never}
    toggleCenter={panel.toggle}
    {...calls}
    useUnread={hookOf(unread)}
    useRolling={hookOf(rolling)}
    useCenterPanel={hookOf(panel.store)}
  />)
  return { panel, unread, rolling, calls }
}

it('counts the unread in its corner, amber when one needs the user, 99+ beyond', () => {
  const { unread } = bell()
  const button = screen.getByRole('button', { name: '通知' })
  expect(button.querySelector('[data-level]')).toBeNull()
  act(() => { unread.set({ count: 6, hasAction: true }) })
  const badge = screen.getByRole('button', { name: '通知 · 6 条未读' }).querySelector('[data-level]')
  expect(badge?.textContent).toBe('6')
  expect(badge?.getAttribute('data-level')).toBe('action')
  act(() => { unread.set({ count: 120, hasAction: false }) })
  expect(screen.getByRole('button', { name: '通知 · 120 条未读' }).querySelector('[data-level="info"]')?.textContent).toBe('99+')
})

it('opens and closes the center, pressed while it shows', () => {
  const { panel } = bell()
  const button = screen.getByRole('button', { name: '通知' })
  fireEvent.click(button)
  expect(panel.store.getSnapshot()).toEqual({ isOpen: true, anchor: button })
  expect(button.getAttribute('aria-pressed')).toBe('true')
  expect(button.hasAttribute('data-oa-bar-icon-button')).toBe(true)
  fireEvent.click(button)
  expect(panel.store.getSnapshot()).toEqual({ isOpen: false })
})

it('rolls one notice out as a line: its name, what happened, the summary and, needing the user, one button going there', () => {
  const { rolling, calls } = bell()
  const notice = approval('localhost:5173', { summary: 'pnpm build && pnpm preview' })
  act(() => { rolling.set({ notices: [notice], level: 'action' }) })
  const line = screen.getByRole('status')
  expect(line.dataset.level).toBe('action')
  expect(line.textContent).toContain('localhost:5173等你批准pnpm build && pnpm preview')
  // The plugin's own buttons are the center's: the line has its kind's one, going where the line goes (S11 2.8).
  expect(screen.queryByRole('button', { name: '允许一次' })).toBeNull()
  const bellButton = screen.getByRole('button', { name: '通知' })
  fireEvent.click(screen.getByRole('button', { name: '去批准' }))
  expect(calls.openRoll).toHaveBeenCalledTimes(1)
  expect(calls.openRoll).toHaveBeenLastCalledWith({ notices: [notice], level: 'action' }, bellButton)
  fireEvent.click(line)
  expect(calls.openRoll).toHaveBeenCalledTimes(2)
  expect(calls.openRoll).toHaveBeenLastCalledWith({ notices: [notice], level: 'action' }, bellButton)
  fireEvent.pointerEnter(line)
  expect(calls.holdRoll).toHaveBeenLastCalledWith(true)
  fireEvent.pointerLeave(line)
  expect(calls.holdRoll).toHaveBeenLastCalledWith(false)
})

it('says 「去看看」 on the button of a kind that gives no words for it, and has no button on an info line', () => {
  const { rolling } = bell()
  act(() => { rolling.set({ notices: [noticeView('构建停了', { kind: 'chat.error', level: 'action', tone: 'danger', event: '出错停下' })], level: 'action' }) })
  expect(screen.getAllByRole('button').map(button => button.textContent)).toContain('去看看')
  act(() => { rolling.set({ notices: [noticeView('修登录被踢出')], level: 'info' }) })
  expect(screen.queryByRole('button', { name: '去看看' })).toBeNull()
})

it('says several notices as 「n 条新通知」 and their names, without buttons', () => {
  const { rolling } = bell()
  act(() => { rolling.set({ notices: [noticeView('修登录被踢出'), approval('周报草稿')], level: 'action' }) })
  expect(screen.getByRole('status').textContent).toBe('2 条新通知修登录被踢出、周报草稿')
  expect(screen.queryByRole('button', { name: '去批准' })).toBeNull()
})

it('keeps the line drawn while it rolls back in, and hides it while the center is open', () => {
  const { rolling, panel } = bell()
  act(() => { rolling.set({ notices: [noticeView('a')], level: 'info' }) })
  act(() => { rolling.set(undefined) })
  expect(screen.getByRole('status').hasAttribute('data-leaving')).toBe(true)
  act(() => { vi.advanceTimersByTime(140) })
  expect(screen.queryByRole('status')).toBeNull()
  act(() => { rolling.set({ notices: [noticeView('b')], level: 'info' }) })
  act(() => { panel.toggle(screen.getByRole('button', { name: '通知' })) })
  expect(screen.queryByRole('status')).toBeNull()
})

it('marks a bell on a side bar, where the line goes across into the canvas with a tip', () => {
  bell('left')
  expect(screen.getByRole('button', { name: '通知' }).parentElement?.closest('[data-side-bar]')).not.toBeNull()
})

it('draws the application\'s own notice with its own buttons, each pressed without opening the notice (S16)', () => {
  const { rolling, calls } = bell()
  const unreachable = noticeView('后台', {
    kind: 'host.unreachable', level: 'action', tone: 'attention', event: '连不上后台', isFromApp: true,
    actions: [{ id: 'retry', label: '重试' }, { id: 'restart', label: '重启后台' }],
  })
  act(() => { rolling.set({ notices: [unreachable], level: 'action' }) })
  const line = screen.getByRole('status')
  expect([...line.querySelectorAll('button')].map(button => button.textContent)).toEqual(['重试', '重启后台'])
  fireEvent.click(screen.getByRole('button', { name: '重启后台' }))
  expect(calls.runAction).toHaveBeenCalledWith(unreachable.key, 'restart')
  expect(calls.openRoll).not.toHaveBeenCalled()
})
