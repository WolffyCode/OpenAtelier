/**
 * What the notice center lists under each filter and in which groups (S11 2.7): the ones needing the user on top, then
 * today's, then the earlier ones, then the application's own. Pure, so the rule is tested apart from the drawing; what
 * is read, resolved and kept is the model's.
 * @module
 */
import { isToday } from '@openatelier/shell/client/relative-time'
import type { NoticeView } from '../../contract.ts'

/** The three filters over the list: every notice, the ones needing the user, the unread ones. */
export type CenterFilter = 'all' | 'action' | 'unread'

/** A group of the list, in the order they are drawn. */
export type CenterGroupName = 'action' | 'today' | 'earlier' | 'app'

/** One group and its notices, newest first. */
export interface CenterGroup {
  readonly name: CenterGroupName
  readonly notices: readonly NoticeView[]
}

/** How many notices each filter shows, written on its chip. */
export type FilterCounts = Readonly<Record<CenterFilter, number>>

/**
 * @param notice - a notice.
 * @returns whether it still waits for the user: an `action` one its plugin has not resolved.
 */
export function needsUser(notice: NoticeView): boolean {
  return notice.level === 'action' && !notice.isResolved
}

/**
 * @param notice - a notice.
 * @returns whether it stands with the notices needing the user: waiting, or resolved less than 2 seconds ago so its
 *   outcome shows where it was answered (S11 2.7「批完」).
 */
export function standsWithWaiting(notice: NoticeView): boolean {
  return needsUser(notice) || (notice.level === 'action' && notice.isSettling)
}

/**
 * @param notice - a notice.
 * @param filter - the chosen filter.
 * @returns whether the filter shows it.
 */
function isShownBy(notice: NoticeView, filter: CenterFilter): boolean {
  if (filter === 'action') return standsWithWaiting(notice)
  if (filter === 'unread') return !notice.isRead
  return true
}

/**
 * @param notices - every notice kept, newest first.
 * @returns the count on each filter's chip.
 */
export function filterCounts(notices: readonly NoticeView[]): FilterCounts {
  return {
    all: notices.length,
    action: notices.filter(needsUser).length,
    unread: notices.filter(notice => !notice.isRead).length,
  }
}

/**
 * @param notices - every notice kept, newest first.
 * @param filter - the chosen filter.
 * @param now - current epoch ms, for what counts as today.
 * @returns the groups with something in them, in order.
 */
export function centerGroups(notices: readonly NoticeView[], filter: CenterFilter, now: number): readonly CenterGroup[] {
  const shown = notices.filter(notice => isShownBy(notice, filter))
  const waiting = shown.filter(standsWithWaiting)
  const rest = shown.filter(notice => !standsWithWaiting(notice))
  const fromSessions = rest.filter(notice => !notice.isFromApp)
  const groups: readonly CenterGroup[] = [
    { name: 'action', notices: waiting },
    { name: 'today', notices: fromSessions.filter(notice => isToday(notice.time, now)) },
    { name: 'earlier', notices: fromSessions.filter(notice => !isToday(notice.time, now)) },
    { name: 'app', notices: rest.filter(notice => notice.isFromApp) },
  ]
  return groups.filter(group => group.notices.length > 0)
}
