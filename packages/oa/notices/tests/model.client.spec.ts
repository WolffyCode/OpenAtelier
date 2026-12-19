/** The notice model (E6, S11 二): levels, merging by Session, reading, clearing, resolving, opening and the marks. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoticeKey } from '../src/contract.ts'
import { KEPT_WRITE_DELAY_MS } from '../src/client/kept.ts'
import { SETTLE_MS } from '../src/client/model.ts'
import { filterCounts } from '../src/client/ui/center-groups.ts'
import { INFO_ROLL_MS } from '../src/client/rolling.ts'
import { CANVAS_A, CANVAS_B, memoryStorage, noticeModel, placeOn } from './support/notice-fixtures.client.ts'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 18, 9, 0))
})
afterEach(() => { vi.useRealTimers() })

const key = (id: string) => `chat/${id}` as NoticeKey
const reply = (id: string, sessionId: string, extra = {}) => ({
  id, kind: 'chat.replied', title: '登录接口重构', about: { sessionId }, ...extra,
})
const approval = (id: string, sessionId: string) => ({
  id, kind: 'chat.approval', title: '登录接口重构', about: { sessionId },
  actions: [{ id: 'allow', label: '允许一次' }, { id: 'deny', label: '不行' }],
})

describe('posting', () => {
  it('fills in the kind, never posts above it, cuts the title, and drops a kind the plugin did not register', () => {
    const { model, chat } = noticeModel()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    chat.post({ id: 'a', kind: 'chat.replied', level: 'action', title: '一个很长很长很长很长很长很长很长很长的会话名字超过了二十四个字' })
    model.channel('other').post({ id: 'b', kind: 'chat.replied', title: 'x' })
    chat.post({ id: 'c', kind: 'chat.unknown', title: 'x' })
    const [notice] = model.notices.getSnapshot()
    expect(model.notices.getSnapshot()).toHaveLength(1)
    expect(notice).toMatchObject({ key: key('a'), level: 'info', event: '回了话', icon: 'github/comment', tone: 'primary' })
    expect(notice?.goLabel).toBeUndefined()
    expect(Array.from(notice?.title ?? '')).toHaveLength(24)
    expect(errors).toHaveBeenCalledTimes(2)
  })

  it('carries its kind\'s words for the button of the line it rolls out', () => {
    const { model, chat } = noticeModel()
    chat.post({ id: 'ask', kind: 'chat.approval', title: 'localhost:5173', ask: 'approval' })
    expect(model.notices.getSnapshot()[0]?.goLabel).toBe('去批准')
  })

  it('draws at most 2 buttons, and up to 4 choices for a question, dropping the ones past that', () => {
    const { model, chat } = noticeModel()
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const buttons = (count: number) => Array.from({ length: count }, (_, index) => ({ id: String(index), label: String(index) }))
    chat.post({ ...approval('ask', 's1'), actions: buttons(3) })
    vi.advanceTimersByTime(10)
    chat.post({ id: 'q4', kind: 'chat.approval', title: 'x', about: { sessionId: 's2' }, ask: 'question', actions: buttons(4) })
    vi.advanceTimersByTime(10)
    chat.post({ id: 'q5', kind: 'chat.approval', title: 'x', about: { sessionId: 's3' }, ask: 'question', actions: buttons(5) })
    const counts = Object.fromEntries(model.notices.getSnapshot().map(row => [row.key, row.actions.length]))
    expect(counts).toEqual({ [key('ask')]: 2, [key('q4')]: 4, [key('q5')]: 4 })
    expect(warnings).toHaveBeenCalledTimes(2)
  })

  it('merges a Session’s news into one row, newest on top, while a request stands alone', () => {
    const { model, chat } = noticeModel()
    chat.post(reply('r1', 's'))
    vi.advanceTimersByTime(1000)
    chat.post(reply('r2', 's', { event: '跑完了' }))
    vi.advanceTimersByTime(1000)
    chat.post(approval('ask', 's'))
    const rows = model.notices.getSnapshot()
    expect(rows.map(row => row.key)).toEqual([key('ask'), key('r2')])
    expect(rows[1]?.merged.map(merged => merged.key)).toEqual([key('r1')])
    expect(model.unread.getSnapshot()).toEqual({ count: 2, hasAction: true })
  })

  it('counts how many cards show the Session and names the canvas of the card looked at last', () => {
    const { model, chat, canvases } = noticeModel()
    canvases.open('s', [placeOn(CANVAS_A, 'left'), placeOn(CANVAS_B, 'right')])
    canvases.look(['left'])
    canvases.look([])
    chat.post(reply('r', 's'))
    expect(model.notices.getSnapshot()[0]).toMatchObject({ cardCount: 2, canvas: { id: CANVAS_A, name: '登录重构' }, sourceKindName: '对话' })
  })
})

describe('reading', () => {
  it('reads a quiet notice as it comes, posted or turned quiet: no unread dot, not under 「未读」, never counted (S11 2.4)', () => {
    const { model, chat } = noticeModel()
    chat.post({ id: 'synced', kind: 'chat.synced', title: '后台同步完了', about: { sessionId: 'a' } })
    chat.post({ id: 'news', kind: 'chat.replied', title: '修登录被踢出', about: { sessionId: 'b' } })
    const isReadOf = (id: string) => model.notices.getSnapshot().find(notice => notice.key === key(id))?.isRead
    expect(isReadOf('synced')).toBe(true)
    expect(model.unread.getSnapshot().count).toBe(1)
    expect(filterCounts(model.notices.getSnapshot()).unread).toBe(1)
    chat.update('news', { level: 'quiet' })
    expect(isReadOf('news')).toBe(true)
    expect(model.unread.getSnapshot().count).toBe(0)
    expect(filterCounts(model.notices.getSnapshot()).unread).toBe(0)
  })

  it('reads news about a Session being looked at as it comes, without rolling; a request still rolls and stays unread', () => {
    const { model, chat, canvases } = noticeModel()
    canvases.open('s', [placeOn(CANVAS_A, 'card')])
    canvases.look(['card'])
    chat.post(reply('r', 's'))
    expect(model.notices.getSnapshot()[0]?.isRead).toBe(true)
    expect(model.rolling.getSnapshot()).toBeUndefined()
    vi.advanceTimersByTime(10)
    chat.post(approval('ask', 's'))
    expect(model.notices.getSnapshot()[0]).toMatchObject({ key: key('ask'), isRead: false })
    expect(model.rolling.getSnapshot()?.level).toBe('action')
  })

  it('reads news once a card of its Session is looked at, and takes it off the rolling line', () => {
    const { model, chat, canvases } = noticeModel()
    canvases.open('s', [placeOn(CANVAS_A, 'card')])
    chat.post(reply('r', 's'))
    expect(model.rolling.getSnapshot()?.notices.map(notice => notice.key)).toEqual([key('r')])
    canvases.look(['card'])
    expect(model.unread.getSnapshot().count).toBe(0)
    expect(model.rolling.getSnapshot()).toBeUndefined()
  })

  it('marks all read but the requests, and pressing a button reads the notice and hands the press to its plugin', () => {
    const { model, chat } = noticeModel()
    const pressed = vi.fn()
    chat.onAction(pressed)
    chat.post(reply('r', 's1'))
    chat.post(approval('ask', 's2'))
    model.markAllRead()
    expect(model.unread.getSnapshot()).toEqual({ count: 1, hasAction: true })
    model.runAction(key('ask'), 'allow')
    expect(pressed).toHaveBeenCalledWith({ id: 'ask', actionId: 'allow' })
    expect(model.unread.getSnapshot()).toEqual({ count: 0, hasAction: false })
  })
})

describe('clearing and resolving', () => {
  it('never clears a request still waiting, clears what was read, and takes that back', () => {
    const { model, chat } = noticeModel()
    chat.post(approval('ask', 's1'))
    vi.advanceTimersByTime(10)
    chat.post(reply('r', 's2'))
    expect(model.clear(key('ask')).count).toBe(0)
    model.markRead(key('r'))
    const cleared = model.clearRead()
    expect(cleared.count).toBe(1)
    expect(model.notices.getSnapshot().map(row => row.key)).toEqual([key('ask')])
    cleared.undo()
    expect(model.notices.getSnapshot().map(row => row.key)).toEqual([key('r'), key('ask')])
  })

  it('shows what came of a resolved request for 2 seconds with the ones needing the user, then merges it with its news', () => {
    const { model, chat } = noticeModel()
    chat.post(reply('r', 's'))
    vi.advanceTimersByTime(1000)
    chat.post(approval('ask', 's'))
    chat.resolve('ask', '已允许一次')
    expect(model.notices.getSnapshot()[0]).toMatchObject({ key: key('ask'), isResolved: true, isSettling: true, outcome: '已允许一次', isRead: true })
    vi.advanceTimersByTime(SETTLE_MS)
    const [row] = model.notices.getSnapshot()
    expect(row).toMatchObject({ key: key('ask'), isSettling: false })
    expect(row?.merged.map(merged => merged.key)).toEqual([key('r')])
  })

  it('drops a Session’s news when its last card closes and keeps its requests', () => {
    const { model, chat, canvases } = noticeModel()
    canvases.open('s', [placeOn(CANVAS_A, 'card')])
    chat.post(reply('r', 's'))
    chat.post(approval('ask', 's'))
    canvases.open('s', [])
    expect(model.notices.getSnapshot().map(row => row.key)).toEqual([key('ask')])
  })

  it('keeps notices and do not disturb across a restart, but not a request still waiting', () => {
    const storage = memoryStorage()
    const first = noticeModel(storage)
    first.chat.post(reply('r', 's'))
    first.chat.post(approval('ask', 's'))
    first.model.setDoNotDisturb(true)
    first.model.dispose()
    const second = noticeModel(storage)
    expect(second.model.notices.getSnapshot().map(row => row.key)).toEqual([key('r')])
    expect(second.model.doNotDisturb.getSnapshot()).toBe(true)
  })

  it('goes on as asked when this device\'s storage is full or blocked: do not disturb turns, notices come and are counted (审查 3.2)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const refuse = (): never => { throw new Error('SecurityError') }
    const blocked = {
      get length(): number { return refuse() }, key: refuse, getItem: refuse, removeItem: refuse,
      setItem: () => { throw new Error('QuotaExceededError') },
    }
    const { model, chat } = noticeModel(blocked)
    expect(model.doNotDisturb.getSnapshot()).toBe(false)
    model.setDoNotDisturb(true)
    expect(model.doNotDisturb.getSnapshot()).toBe(true)
    chat.post(reply('r', 's'))
    vi.advanceTimersByTime(KEPT_WRITE_DELAY_MS)
    model.keepNow()
    expect(model.notices.getSnapshot().map(row => row.key)).toEqual([key('r')])
    expect(model.unread.getSnapshot().count).toBe(1)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('writes a burst of notices to the device once each, keeps the rows that did not change, and writes at once going away (审查 4.2)', () => {
    const storage = memoryStorage()
    const setItem = vi.spyOn(storage, 'setItem')
    const { model, chat, canvases } = noticeModel(storage)
    chat.post(reply('first', 's1'))
    const [first] = model.notices.getSnapshot()
    for (let index = 0; index < 50; index += 1) chat.post(reply(`n${String(index)}`, `s${String(index % 4)}`, { groupKey: `g${String(index)}` }))
    expect(model.notices.getSnapshot().find(row => row.key === key('first'))).toBe(first)
    expect(canvases.retained).toEqual(new Set(['s0', 's1', 's2', 's3']))
    expect(setItem).not.toHaveBeenCalled()
    vi.advanceTimersByTime(KEPT_WRITE_DELAY_MS)
    // One storage key a notice: the first and the 50 more, each written once.
    expect(setItem).toHaveBeenCalledTimes(51)
    chat.post(reply('late', 's1', { groupKey: 'late' }))
    model.keepNow()
    expect(setItem).toHaveBeenCalledTimes(52)
    chat.post(reply('last', 's1', { groupKey: 'last' }))
    model.dispose()
    expect(setItem).toHaveBeenCalledTimes(53)
    expect(canvases.retained).toEqual(new Set())
  })
})

describe('opening', () => {
  it('opens a card on the canvas shown for a Session with none, goes to its only card, and asks which of several', async () => {
    const { model, chat, canvases } = noticeModel()
    chat.post(reply('r', 's'))
    await expect(model.open(key('r'))).resolves.toEqual({ kind: 'went' })
    expect(canvases.openSession).toHaveBeenCalledWith('s')
    const only = placeOn(CANVAS_B, 'only')
    canvases.open('s', [only])
    await model.open(key('r'))
    expect(canvases.go).toHaveBeenCalledWith(only)
    const left = placeOn(CANVAS_A, 'left')
    const right = placeOn(CANVAS_B, 'right')
    canvases.open('s', [left, right])
    canvases.look(['left'])
    canvases.look([])
    await expect(model.open(key('r'))).resolves.toEqual({ kind: 'choose', places: [left, right], preferred: left })
    await model.openPlace(key('r'), right)
    expect(canvases.go).toHaveBeenLastCalledWith(right)
    await expect(model.open(key('r'))).resolves.toMatchObject({ preferred: right })
  })

  it('keeps the card picked under the Session the notice opens, its target, when it is about another (审查 4.3)', async () => {
    const { model, chat, canvases } = noticeModel()
    chat.post(reply('r', 'about-session', { target: { sessionId: 'target-session' } }))
    const left = placeOn(CANVAS_A, 'left')
    const right = placeOn(CANVAS_B, 'right')
    canvases.open('target-session', [left, right])
    canvases.look(['left'])
    canvases.look([])
    await expect(model.open(key('r'))).resolves.toMatchObject({ kind: 'choose', preferred: left })
    await model.openPlace(key('r'), right)
    await expect(model.open(key('r'))).resolves.toMatchObject({ preferred: right })
  })

  it('goes to the card a notice is about, on its canvas', async () => {
    const { model, chat, canvases } = noticeModel()
    chat.post({ id: 'c', kind: 'chat.replied', title: '测试报告', about: { cardId: placeOn(CANVAS_B, 'card').cardId, canvasId: CANVAS_B } })
    await model.open(key('c'))
    expect(canvases.goToCard).toHaveBeenCalledWith(placeOn(CANVAS_B, 'card').cardId, undefined, CANVAS_B)
    expect(model.notices.getSnapshot()[0]?.isRead).toBe(true)
  })
})

describe('marks for the canvases', () => {
  it('marks each canvas and each card of the canvas shown by its highest unread level, worded by the newest of it', () => {
    const { model, chat, canvases } = noticeModel()
    canvases.open('s1', [placeOn(CANVAS_A, 'a1'), placeOn(CANVAS_B, 'b1')])
    canvases.open('s2', [placeOn(CANVAS_A, 'a2')])
    chat.post(reply('r1', 's1'))
    vi.advanceTimersByTime(10)
    chat.post(approval('ask', 's1'))
    vi.advanceTimersByTime(10)
    chat.post(reply('r2', 's2', { event: '跑完了' }))
    vi.advanceTimersByTime(10)
    chat.post({ id: 'q', kind: 'chat.synced', title: 'x', about: { sessionId: 's2' } })
    expect([...model.unreadByCanvas.getSnapshot()]).toEqual([
      [CANVAS_A, { level: 'action', word: '等你批准' }],
      [CANVAS_B, { level: 'action', word: '等你批准' }],
    ])
    expect([...model.unreadByCard.getSnapshot()]).toEqual([
      [placeOn(CANVAS_A, 'a2').cardId, { level: 'info', word: '跑完了' }],
      [placeOn(CANVAS_A, 'a1').cardId, { level: 'action', word: '等你批准' }],
    ])
    canvases.show(CANVAS_B)
    expect([...model.unreadByCard.getSnapshot().keys()]).toEqual([placeOn(CANVAS_B, 'b1').cardId])
  })
})

describe('the rolling line', () => {
  it('rolls what comes, as rows of the center, and goes back 5 seconds later', () => {
    const { model, chat } = noticeModel()
    chat.post(reply('r', 's'))
    expect(model.rolling.getSnapshot()?.notices[0]).toBe(model.notices.getSnapshot()[0])
    vi.advanceTimersByTime(INFO_ROLL_MS)
    expect(model.rolling.getSnapshot()).toBeUndefined()
  })

  it('rolls only requests while do not disturb is on, and still counts the news', () => {
    const { model, chat } = noticeModel()
    model.setDoNotDisturb(true)
    chat.post(reply('r', 's1'))
    expect(model.rolling.getSnapshot()).toBeUndefined()
    expect(model.unread.getSnapshot().count).toBe(1)
    chat.post(approval('ask', 's2'))
    expect(model.rolling.getSnapshot()?.level).toBe('action')
  })
})
