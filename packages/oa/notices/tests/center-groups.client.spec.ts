/** What the notice center lists under each filter and in which groups (S11 2.7). */
import { expect, it } from 'vitest'
import { centerGroups, filterCounts, needsUser } from '../src/client/ui/center-groups.ts'
import { approval, noticeView, NOW } from './support/notice-views.client.ts'

const yesterday = new Date(2026, 11, 15, 22).getTime()
const notices = [
  approval('build'),
  noticeView('login'),
  noticeView('weekly', { isRead: true }),
  approval('deploy', { isResolved: true, isRead: true }),
  noticeView('redis', { time: yesterday, isRead: true }),
]
const names = (groups: ReturnType<typeof centerGroups>) => groups.map(group => [group.name, group.notices.map(notice => notice.title)])

it('puts what waits for the user on top, then today, then earlier by the calendar day', () => {
  expect(names(centerGroups(notices, 'all', NOW))).toEqual([
    ['action', ['build']],
    ['today', ['login', 'weekly', 'deploy']],
    ['earlier', ['redis']],
  ])
})

it('lets a resolved action notice leave the top group', () => {
  expect(needsUser(approval('a'))).toBe(true)
  expect(needsUser(approval('a', { isResolved: true }))).toBe(false)
  expect(needsUser(noticeView('a'))).toBe(false)
})

it('filters to what needs the user or to the unread, leaving empty groups out', () => {
  expect(names(centerGroups(notices, 'action', NOW))).toEqual([['action', ['build']]])
  expect(names(centerGroups(notices, 'unread', NOW))).toEqual([['action', ['build']], ['today', ['login']]])
  expect(centerGroups([], 'all', NOW)).toEqual([])
})

it('counts each filter on its chip', () => {
  expect(filterCounts(notices)).toEqual({ all: 5, action: 1, unread: 2 })
})

it('keeps an answered approval on top for its 2 seconds, then lets it go to today', () => {
  const settling = approval('build', { isResolved: true, isSettling: true, outcome: '已允许一次' })
  expect(names(centerGroups([settling], 'all', NOW))).toEqual([['action', ['build']]])
  expect(names(centerGroups([settling], 'action', NOW))).toEqual([['action', ['build']]])
  expect(names(centerGroups([{ ...settling, isSettling: false }], 'all', NOW))).toEqual([['today', ['build']]])
  expect(filterCounts([settling]).action).toBe(0)
})

it('puts the application\'s own notices last, under 「软件和后台」, whatever the day', () => {
  const backend = noticeView('后台', { level: 'quiet', isFromApp: true, isRead: true, time: yesterday })
  expect(names(centerGroups([backend, noticeView('login')], 'all', NOW))).toEqual([['today', ['login']], ['app', ['后台']]])
})
