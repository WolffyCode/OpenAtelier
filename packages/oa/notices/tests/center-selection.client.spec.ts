/** Which row of the notice center the keyboard works on (S11 2.7「选中哪一行」). */
import { expect, it } from 'vitest'
import type { NoticeKey } from '../src/contract.ts'
import { centerGroups } from '../src/client/ui/center-groups.ts'
import { openingSelection, steppedSelection } from '../src/client/ui/center-selection.ts'
import { approval, noticeView, NOW } from './support/notice-views.client.ts'

const ROWS = ['a', 'b', 'c'].map(id => `component-chat/${id}` as NoticeKey)

it('opens on the first row needing the user, and on none without that group', () => {
  const waiting = approval('localhost:5173')
  expect(openingSelection(centerGroups([noticeView('修登录被踢出'), waiting], 'all', NOW))).toBe(waiting.key)
  expect(openingSelection(centerGroups([noticeView('修登录被踢出')], 'all', NOW))).toBeUndefined()
})

it('steps to the next or the one before, stays at the ends, and starts from the first or the last', () => {
  expect(steppedSelection(ROWS, ROWS[0], 1)).toBe(ROWS[1])
  expect(steppedSelection(ROWS, ROWS[2], 1)).toBe(ROWS[2])
  expect(steppedSelection(ROWS, ROWS[0], -1)).toBe(ROWS[0])
  expect(steppedSelection(ROWS, undefined, 1)).toBe(ROWS[0])
  expect(steppedSelection(ROWS, undefined, -1)).toBe(ROWS[2])
  expect(steppedSelection([], undefined, 1)).toBeUndefined()
})
