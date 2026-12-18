/** What the notice center lists under each filter and in which groups (S11 2.7). */
import { expect, it } from 'vitest'
import { centerGroups, filterCounts, needsUser } from '../src/client/ui/center-groups.ts'
import { approval, noticeView, NOW } from './support/notice-views.ts'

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
