import { expect, it } from 'vitest'
import {
  BAR_GAP_PX, BOTTOM_BAR_PX, CROSS_BAR_END_PX, PLAIN_BUTTON_PX, SIDE_BAR_PX, TOP_ROW_PX, barGridVariables,
} from '../src/client/bar-grid.ts'

const STEP_PX = PLAIN_BUTTON_PX + BAR_GAP_PX

it('goes on in the same steps around every corner: a side bar\'s first button is one step from the row it meets', () => {
  const rowMiddle = TOP_ROW_PX / 2
  const sideBarFirst = TOP_ROW_PX + PLAIN_BUTTON_PX / 2
  expect(sideBarFirst - rowMiddle).toBe(STEP_PX)
  expect(BOTTOM_BAR_PX).toBe(TOP_ROW_PX)
  // The first button of a top or bottom bar is in the side bar's column.
  expect(CROSS_BAR_END_PX + PLAIN_BUTTON_PX / 2).toBe(SIDE_BAR_PX / 2)
})

it('gives the window its own sizes, and a smaller picture whole pixels in the same proportions', () => {
  expect(barGridVariables()).toEqual({
    '--oa-bar-button': '28px', '--oa-bar-gap': '6px', '--oa-bar-row': '20px', '--oa-bar-column': '22px',
  })
  expect(barGridVariables(6 / 7)).toEqual({
    '--oa-bar-button': '24px', '--oa-bar-gap': '5px', '--oa-bar-row': '17px', '--oa-bar-column': '19px',
  })
})
