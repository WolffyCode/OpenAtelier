// @vitest-environment jsdom
/** The notice center (S11 2.7): groups, filters, reading and clearing, do not disturb, the undo bar and closing. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasSummary } from '@openatelier/canvas/client/canvases-contract'
import type { ContentPlace, PlaceDescription } from '@openatelier/canvas/client/contract'
import type { CanvasId } from '@openatelier/canvas/types'
import type { ClearedNotices, NoticeOpening, NoticeView, UnreadCount } from '../src/contract.ts'
import { centerPanelStore } from '../src/client/ui/center-panel.ts'
import { zh } from '../src/client/ui/locales.ts'
import { NoticeCenter } from '../src/client/ui/NoticeCenter.tsx'
import { hookOf } from './support/hooks.client.ts'
import { approval, noticeView, NOW, PURPLE_CANVAS } from './support/notice-views.client.ts'
import { wordsOfPlace, wordsOfWhereChooser } from '../../canvas/src/client/place-words.ts'
import { zh as canvasZh, type CanvasLocaleKey } from '../../canvas/src/client/locales.ts'

type Key = keyof typeof zh
/** The Chinese copy with its placeholders filled, as the host's `t` does. */
const t = (key: Key, values: Record<string, unknown> = {}) => zh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))

// jsdom has no scrollIntoView; the center calls it on the row the keyboard steps to.
const scrollIntoView = vi.fn()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(NOW)
  Element.prototype.scrollIntoView = scrollIntoView
  scrollIntoView.mockClear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const SHOWN = brandString<CanvasId>('c1')
const OTHER = brandString<CanvasId>('c2')
const CANVASES: readonly CanvasSummary[] = [
  { id: OTHER, name: '周报', color: 'teal', isDefault: false, cardCount: 1, mode: 'free' },
  { id: SHOWN, name: '登录重构', color: 'purple', isDefault: true, cardCount: 2, mode: 'free' },
]
const at = (canvasId: CanvasId, card: string): ContentPlace => ({ canvasId, cardId: card as never, componentId: `${card}-tab` as never })
/** The canvas says the places, in its Chinese copy (place-words.ts). */
const canvasCopy = (key: CanvasLocaleKey, params: Record<string, unknown> = {}) =>
  canvasZh[key].replaceAll(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))

const DESCRIPTIONS: Record<string, PlaceDescription> = {
  'a-tab': { glyph: 'github/comment', name: { tab: '修登录被踢出' }, side: 'left', sideOfTabs: { index: 1, count: 1 }, state: 'seen' },
  'b-tab': { glyph: 'github/comment', name: { tab: '修登录被踢出' }, side: 'right', sideOfTabs: { index: 2, count: 2 }, state: 'offScreen' },
  'c-tab': { glyph: 'github/comment', name: { tab: '修登录被踢出' }, side: undefined, sideOfTabs: { index: 1, count: 1 }, state: 'otherCanvas' },
}

function center(list: readonly NoticeView[], options: {
  readonly isDoNotDisturb?: boolean
  readonly cleared?: ClearedNotices
  readonly opening?: NoticeOpening
  readonly openSettingsPage?: () => void
} = {}) {
  const panel = centerPanelStore()
  const notices = createSnapshotStore(list)
  const unread = createSnapshotStore<UnreadCount>({ count: list.filter(notice => !notice.isRead).length, hasAction: false })
  const doNotDisturb = createSnapshotStore(options.isDoNotDisturb ?? false)
  const calls = {
    markRead: vi.fn(), markAllRead: vi.fn(), clear: vi.fn(), runAction: vi.fn(),
    setDoNotDisturb: vi.fn((isOn: boolean) => { doNotDisturb.set(isOn) }),
    clearRead: vi.fn(() => options.cleared ?? { count: 0, undo: () => {} }),
    open: vi.fn(async () => options.opening ?? { kind: 'went' as const }),
    openPlace: vi.fn(async () => {}),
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
    describePlace={(place: ContentPlace) => DESCRIPTIONS[place.componentId]}
    placeWords={(place: PlaceDescription) => wordsOfPlace(place, canvasCopy)}
    whereChooserWords={(name: string, count: number) => wordsOfWhereChooser(name, count, canvasCopy)}
    useCanvasList={hookOf(createSnapshotStore(CANVASES))}
    useCanvasShown={hookOf(createSnapshotStore(SHOWN))}
    useSettingsPage={select => select(options.openSettingsPage)}
  />)
  act(() => { panel.toggle(bell) })
  return { panel, calls, bell }
}

/** The words on the buttons that have any; the row's 「标为已读」「清掉」 are icons. */
const worded = (buttons: readonly HTMLElement[]) => buttons.map(button => button.textContent).filter(text => text !== '')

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
  // A chip's name is its filter and its count: 「全部标为已读」 is not one.
  const chip = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}\\d`, 'u') })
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
  expect(calls.open).toHaveBeenCalledWith(rowOf('b').dataset.oaNoticeRow)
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

it('goes to the notifications page of the settings from the head and the foot, and offers neither without settings', () => {
  const openSettingsPage = vi.fn()
  center([noticeView('a')], { openSettingsPage })
  fireEvent.click(screen.getByRole('button', { name: '按种类关提醒' }))
  fireEvent.click(screen.getByRole('button', { name: '按种类关提醒…' }))
  expect(openSettingsPage).toHaveBeenCalledTimes(2)
  cleanup()
  center([noticeView('a')])
  expect(screen.queryByRole('button', { name: /按种类关提醒/u })).toBeNull()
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

it('answers an approval in the center: its command to look at, then 「允许一次 ⌘↩」「这个会话都允许」「不行」 and 「去看看 ›」', () => {
  const { calls } = center([approval('localhost:5173', {
    ask: 'approval', command: { text: 'pnpm build && pnpm preview', cwd: 'acme-api' }, wider: { id: 'allow-session', label: '这个会话都允许' },
  })])
  const row = rowOf('localhost:5173')
  const buttonNames = () => worded(within(row).getAllByRole('button'))
  expect(buttonNames()).toEqual(['允许一次', '不行', '看命令'])
  fireEvent.click(within(row).getByRole('button', { name: '看命令' }))
  expect(row.querySelector('code')?.textContent).toBe('acme-api ❯ pnpm build && pnpm preview')
  expect(buttonNames()).toEqual(['允许一次⌘↩', '这个会话都允许', '不行', '去看看'])
  fireEvent.click(within(row).getByRole('button', { name: '这个会话都允许' }))
  expect(calls.runAction).toHaveBeenLastCalledWith(row.dataset.oaNoticeRow, 'allow-session')
  fireEvent.keyDown(row, { key: 'Enter', metaKey: true })
  expect(calls.runAction).toHaveBeenLastCalledWith(row.dataset.oaNoticeRow, 'allow')
  expect(calls.open).not.toHaveBeenCalled()
  fireEvent.click(within(row).getByRole('button', { name: '去看看' }))
  expect(calls.open).toHaveBeenCalledWith(row.dataset.oaNoticeRow)
})

it('numbers a question\'s answers, which the number keys press, and offers to go and answer', () => {
  const { calls } = center([approval('补会话过期的测试', {
    ask: 'question', event: '问你', actions: [{ id: 'thirty', label: '改成 30 分钟' }, { id: 'fifteen', label: '保持 15 分钟' }],
  })])
  const row = rowOf('补会话过期的测试')
  expect(worded(within(row).getAllByRole('button'))).toEqual(['1改成 30 分钟', '2保持 15 分钟', '去回答'])
  fireEvent.keyDown(row, { key: '2' })
  expect(calls.runAction).toHaveBeenLastCalledWith(row.dataset.oaNoticeRow, 'fifteen')
  fireEvent.keyDown(row, { key: '3' })
  expect(calls.runAction).toHaveBeenCalledTimes(1)
  fireEvent.click(within(row).getByRole('button', { name: '去回答' }))
  expect(calls.open).toHaveBeenCalledWith(row.dataset.oaNoticeRow)
})

it('says what came of an answered approval while it stays on top, without its buttons', () => {
  center([approval('localhost:5173', { ask: 'approval', isResolved: true, isSettling: true, outcome: '已允许一次', time: NOW })])
  const row = rowOf('localhost:5173')
  expect(within(row).getByRole('status').textContent).toBe('已允许一次 · 刚刚')
  expect(within(row).queryByRole('button', { name: '允许一次' })).toBeNull()
  expect(screen.getByRole('group', { name: '要你处理' })).toBeTruthy()
})

it('folds the older notices of a Session under 「还有 n 条」 and back with 「收起」', () => {
  const older = { key: 'component-chat/old' as never, event: '回了话', summary: '先列了一个提纲', time: NOW - 18 * 60_000, isRead: true }
  center([noticeView('整理发版说明', { merged: [older] })])
  expect(screen.queryByText('先列了一个提纲')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '还有 1 条' }))
  expect(screen.getByText('先列了一个提纲')).toBeTruthy()
  expect(screen.getByText('18 分钟前')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '收起' }))
  expect(screen.queryByText('先列了一个提纲')).toBeNull()
})

it('groups the application\'s own notices last, under 「软件和后台」', () => {
  center([noticeView('后台', { level: 'quiet', isFromApp: true, isRead: true }), noticeView('login')])
  expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual(['今天', '软件和后台'])
})

it('goes straight to a notice\'s only card and closes; asks which of several, the canvas shown first, the last used picked', async () => {
  const { calls, panel } = center([noticeView('修登录被踢出')])
  const key = rowOf('修登录被踢出').dataset.oaNoticeRow
  await act(async () => { fireEvent.click(rowOf('修登录被踢出')) })
  expect(calls.open).toHaveBeenCalledWith(key)
  expect(panel.store.getSnapshot()).toEqual({ isOpen: false })
  cleanup()
  const lastUsed = at(SHOWN, 'b')
  const places = [at(OTHER, 'c'), at(SHOWN, 'a'), lastUsed]
  const asked = center([noticeView('修登录被踢出', { cardCount: 3 })], { opening: { kind: 'choose', places, preferred: lastUsed } })
  await act(async () => { fireEvent.click(rowOf('修登录被踢出')) })
  const chooser = screen.getByRole('dialog', { name: '去哪一张？' })
  expect(chooser.textContent).toContain('「修登录被踢出」开在 3 张卡里')
  const groupHeads = [...chooser.querySelectorAll('b')].map(name => name.textContent)
  expect(groupHeads.filter(name => name === '登录重构' || name === '周报')).toEqual(['登录重构', '周报'])
  const choices = [...chooser.querySelectorAll('[data-oa-notice-choice]')]
  expect(choices.map(choice => choice.textContent)).toEqual([
    '1修登录被踢出左边正在看', '2修登录被踢出右边 · 第 2 个页签在屏幕外', '3修登录被踢出',
  ])
  expect(choices[1]?.hasAttribute('data-selected')).toBe(true)
  expect(chooser.textContent).toContain('会先切过去')
  await act(async () => { fireEvent.keyDown(window, { key: '3' }) })
  expect(asked.calls.openPlace).toHaveBeenCalledWith(key, places[0])
  expect(asked.panel.store.getSnapshot()).toEqual({ isOpen: false })
})

it('moves the choice with ↑↓, goes with ↩, and goes back to the center with Esc', async () => {
  const places = [at(SHOWN, 'a'), at(SHOWN, 'b')]
  const { calls, panel } = center([noticeView('修登录被踢出', { cardCount: 2 })], { opening: { kind: 'choose', places } })
  const key = rowOf('修登录被踢出').dataset.oaNoticeRow
  await act(async () => { fireEvent.click(rowOf('修登录被踢出')) })
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: '去哪一张？' })).toBeNull()
  expect(panel.store.getSnapshot().isOpen).toBe(true)
  await act(async () => { fireEvent.click(rowOf('修登录被踢出')) })
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  await act(async () => { fireEvent.keyDown(window, { key: 'Enter' }) })
  expect(calls.openPlace).toHaveBeenCalledWith(key, places[1])
})

it('opens from the rolling line with「去哪一张」beside the notice\'s row at once, and Esc keeps the center without asking again', () => {
  const places = [at(SHOWN, 'a'), at(SHOWN, 'b')]
  const { panel, bell } = center([noticeView('修登录被踢出', { cardCount: 2 })])
  const key = rowOf('修登录被踢出').dataset.oaNoticeRow as never
  act(() => { panel.ask(bell, { key, opening: { kind: 'choose', places, preferred: places[1] ?? places[0] ?? at(SHOWN, 'a') } }) })
  const chooser = screen.getByRole('dialog', { name: '去哪一张？' })
  expect(chooser.querySelectorAll('[data-oa-notice-choice]')[1]?.hasAttribute('data-selected')).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: '去哪一张？' })).toBeNull()
  expect(panel.store.getSnapshot().isOpen).toBe(true)
  // The notices changing under it does not bring the question back.
  fireEvent.click(screen.getByRole('button', { name: /^未读\d/u }))
  expect(screen.queryByRole('dialog', { name: '去哪一张？' })).toBeNull()
})

it('draws up to four answers of a question as numbered buttons, the fourth pressed by 4', () => {
  const answers = ['5 分钟', '15 分钟', '30 分钟', '1 小时'].map((label, at) => ({ id: `option/${String(at)}`, label }))
  const { calls } = center([approval('多久算过期', { ask: 'question', event: '问你', actions: answers })])
  const row = rowOf('多久算过期')
  expect(worded(within(row).getAllByRole('button'))).toEqual(['15 分钟', '215 分钟', '330 分钟', '41 小时', '去回答'])
  fireEvent.keyDown(row, { key: '4' })
  expect(calls.runAction).toHaveBeenLastCalledWith(row.dataset.oaNoticeRow, 'option/3')
})

it('selects the first row needing the user as it opens, and none without one (S11 2.7「选中哪一行」)', () => {
  center([approval('localhost:5173'), noticeView('修登录被踢出')])
  expect(rowOf('localhost:5173').hasAttribute('data-selected')).toBe(true)
  expect(rowOf('修登录被踢出').hasAttribute('data-selected')).toBe(false)
  cleanup()
  center([noticeView('修登录被踢出')])
  expect(document.querySelector('[data-selected]')).toBeNull()
})

it('steps the selection with ↑↓ and answers the selected row with ⌘↩ and the number keys, wherever the keyboard is', () => {
  const answers = ['5 分钟', '15 分钟', '30 分钟', '1 小时'].map((label, at) => ({ id: `option/${String(at)}`, label }))
  const { calls } = center([
    approval('多久算过期', { ask: 'question', event: '问你', actions: answers }),
    approval('localhost:5173', { ask: 'approval', time: NOW - 2 * 60_000 }),
  ])
  const question = rowOf('多久算过期')
  const asking = rowOf('localhost:5173')
  fireEvent.keyDown(window, { key: '4' })
  expect(calls.runAction).toHaveBeenLastCalledWith(question.dataset.oaNoticeRow, 'option/3')
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(asking.hasAttribute('data-selected')).toBe(true)
  expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' })
  expect(scrollIntoView.mock.instances.at(-1)).toBe(asking)
  // The last row stays selected at the end.
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(asking.hasAttribute('data-selected')).toBe(true)
  fireEvent.keyDown(window, { key: 'Enter', metaKey: true })
  expect(calls.runAction).toHaveBeenLastCalledWith(asking.dataset.oaNoticeRow, 'allow')
  // A number on the approval presses nothing.
  fireEvent.keyDown(window, { key: '1' })
  expect(calls.runAction).toHaveBeenCalledTimes(2)
  fireEvent.keyDown(window, { key: 'ArrowUp' })
  expect(question.hasAttribute('data-selected')).toBe(true)
})

it('selects the row the pointer moves over, not one only entered under a resting pointer; ↩ on a row\'s button is the button\'s', () => {
  const { calls } = center([approval('localhost:5173'), noticeView('修登录被踢出')])
  const reply = rowOf('修登录被踢出')
  fireEvent.pointerEnter(reply)
  expect(reply.hasAttribute('data-selected')).toBe(false)
  fireEvent.pointerMove(reply)
  expect(reply.hasAttribute('data-selected')).toBe(true)
  fireEvent.keyDown(within(rowOf('localhost:5173')).getByRole('button', { name: '允许一次' }), { key: 'Enter' })
  expect(calls.open).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(calls.open).toHaveBeenCalledWith(reply.dataset.oaNoticeRow)
})
