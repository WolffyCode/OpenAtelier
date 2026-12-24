/** The application's notice about the link to the backend (G8, S16 三～五): one notice per drop, changed as it goes. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLink, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { HOST_NOTICE_SOURCE, HostNotices, type HostNoticeCopy } from '../src/client/host-notices.ts'
import { INFO_ROLL_MS } from '../src/client/rolling.ts'
import { noticeModel } from './support/notice-fixtures.client.ts'

const START = new Date(2026, 11, 18, 10, 0).getTime()
const COPY: HostNoticeCopy = {
  title: '后台', lost: '后台断开了', retrying: '正在重连',
  nextAttempt: (attempt, seconds) => `第 ${String(attempt)} 次 · ${String(seconds)} 秒后再试`,
  unreachable: '连不上后台', unreachableFor: '试了 2 分钟', retry: '重试', restart: '重启后台', back: '重新连上了', listed: '后台断开',
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})
afterEach(() => { vi.useRealTimers() })

function following(restart?: () => void) {
  const { model } = noticeModel()
  const status = new ValueSource<HostLinkStatus>({ state: 'starting', since: START })
  const reconnect = vi.fn()
  const link: HostLink = { status, reconnect, ...restart === undefined ? {} : { restart } }
  new HostNotices(model.appChannel(HOST_NOTICE_SOURCE), link, () => COPY).follow()
  const set = (next: HostLinkStatus) => { status.set(next) }
  const rows = () => model.notices.getSnapshot()
  return { model, set, rows, reconnect }
}

describe('a link that never got through', () => {
  it('posts nothing: the startup screen says it', () => {
    const { set, rows } = following()
    set({ state: 'failed', since: START, atStart: true })
    expect(rows()).toEqual([])
  })
})

describe('a dropped link', () => {
  it('tells once, under the application, and says the attempt without rolling again', () => {
    const { model, set, rows } = following()
    set({ state: 'connected', since: START })
    set({ state: 'reconnecting', since: START + 1000 })
    expect(rows()).toMatchObject([{ title: '后台断开了', event: '正在重连', level: 'info', isFromApp: true }])
    expect(rows()[0]?.summary).toBeUndefined()
    expect(model.rolling.getSnapshot()?.level).toBe('info')
    vi.advanceTimersByTime(INFO_ROLL_MS)
    set({ state: 'reconnecting', since: START + 1000, attempt: 2, nextAt: Date.now() + 3600 })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]?.summary).toBe('第 2 次 · 4 秒后再试')
    expect(model.rolling.getSnapshot()).toBeUndefined()
    expect(model.unread.getSnapshot()).toEqual({ count: 1, hasAction: false })
  })

  it('needs the user after 2 minutes, with 「重试」 and 「重启后台」, and 「重试」 counts again as news', () => {
    const restart = vi.fn()
    const { model, set, rows, reconnect } = following(restart)
    set({ state: 'connected', since: START })
    set({ state: 'reconnecting', since: START })
    set({ state: 'failed', since: START + 120_000, atStart: false })
    const [notice] = rows()
    expect(notice).toMatchObject({ level: 'action', title: '连不上后台', event: '试了 2 分钟' })
    expect(notice?.actions.map(action => action.label)).toEqual(['重试', '重启后台'])
    expect(model.rolling.getSnapshot()?.level).toBe('action')
    if (notice === undefined) throw new Error('no notice')
    model.runAction(notice.key, 'restart')
    expect(restart).toHaveBeenCalledOnce()
    model.runAction(notice.key, 'retry')
    expect(reconnect).toHaveBeenCalledOnce()
    set({ state: 'reconnecting', since: Date.now() })
    expect(rows()).toMatchObject([{ level: 'info', title: '后台断开了', event: '正在重连', actions: [] }])
  })

  it('offers only 「重试」 where nothing can restart the backend', () => {
    const { set, rows } = following()
    set({ state: 'connected', since: START })
    set({ state: 'reconnecting', since: START })
    set({ state: 'failed', since: START + 120_000, atStart: false })
    expect(rows()[0]?.actions.map(action => action.label)).toEqual(['重试'])
  })

  it('goes once through again, leaving a note under the application that does not count', () => {
    const { model, set, rows } = following()
    set({ state: 'connected', since: START })
    set({ state: 'reconnecting', since: START })
    set({ state: 'failed', since: START + 120_000, atStart: false })
    set({ state: 'connected', since: START + 130_000 })
    expect(rows()).toMatchObject([{ level: 'quiet', title: '后台', event: '重新连上了', isFromApp: true }])
    expect(model.unread.getSnapshot()).toEqual({ count: 0, hasAction: false })
    expect(model.rolling.getSnapshot()).toBeUndefined()
  })
})
