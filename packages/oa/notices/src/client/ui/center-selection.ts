/**
 * Which row of the notice center the keyboard works on (S11 2.7「选中哪一行」): opened, the first row needing the user,
 * none without one; ↑↓ step through the rows shown; ⌘↩ and the number keys answer the selected row. Only this window's
 * drawing state; the notices themselves live in `ctx.noticeCenter`.
 * @module
 */
import type { NoticeAction, NoticeKey, NoticeView } from '../../contract.ts'
import type { CenterGroup } from './center-groups.ts'
import { needsUser } from './center-groups.ts'

/** The answer the number keys reach: 1 to 9. */
const MOST_NUMBERED = 9

/** A key as the selection reads it. */
export interface SelectionKey {
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly altKey: boolean
}

/**
 * The row selected when the center opens.
 * @param groups - the groups shown, in order.
 * @returns the first notice of 「要你处理」; undefined when that group is not shown.
 */
export function openingSelection(groups: readonly CenterGroup[]): NoticeKey | undefined {
  return groups.find(group => group.name === 'action')?.notices[0]?.key
}

/**
 * The row ↑ or ↓ selects: the next one or the one before, staying at the ends; from none, the first or the last.
 * @param rows - the rows shown, top to bottom.
 * @param selected - the row selected now.
 * @param step - 1 for ↓, -1 for ↑.
 * @returns the row to select; undefined when nothing is shown.
 */
export function steppedSelection(rows: readonly NoticeKey[], selected: NoticeKey | undefined, step: 1 | -1): NoticeKey | undefined {
  const at = selected === undefined ? -1 : rows.indexOf(selected)
  if (at === -1) return step === 1 ? rows[0] : rows.at(-1)
  const next = Math.min(rows.length - 1, Math.max(0, at + step))
  return rows[next]
}

/**
 * The button a key presses on the selected row: ⌘↩ an approval's first, 1～9 a question's answers.
 * @param notice - the selected row's notice.
 * @param event - the key.
 * @returns the button; undefined when the key presses none.
 */
export function keyedAction(notice: NoticeView, event: SelectionKey): NoticeAction | undefined {
  if (!needsUser(notice)) return undefined
  const isApprove = notice.ask === 'approval' && event.key === 'Enter' && event.metaKey
  if (isApprove) return notice.actions[0]
  const number = Number(event.key)
  const isNumber = notice.ask === 'question' && Number.isInteger(number) && number >= 1 && number <= MOST_NUMBERED
  const isPlain = !event.metaKey && !event.ctrlKey && !event.altKey
  return isNumber && isPlain ? notice.actions[number - 1] : undefined
}
