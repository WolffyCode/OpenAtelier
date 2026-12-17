/** Where a panel opened from a bar button hangs off its bar (S11 1.5: the Sessions panel, the notice center). */
import { expect, it } from 'vitest'
import { placeOffBar } from '../src/contract.ts'

const size = { width: 1440, height: 900 }
const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })

it('hangs off the top row against the window edge on the button\'s side, 8 in, as tall as leaves 12 at the bottom', () => {
  const top = rect(84, 0, 1432, 40)
  expect(placeOffBar('top', top, rect(132, 6, 160, 34), size)).toEqual({ left: 8, top: 44, bottom: 12 })
  expect(placeOffBar('top', top, rect(1360, 6, 1388, 34), size)).toEqual({ right: 8, top: 44, bottom: 12 })
})

it('rises off the bottom bar, leaving 12 at the top', () => {
  expect(placeOffBar('bottom', rect(8, 864, 1432, 900), rect(20, 868, 48, 896), size)).toEqual({ left: 8, top: 12, bottom: 40 })
})

it('slides out beside a side bar, 4 off it, along its whole length', () => {
  expect(placeOffBar('left', rect(0, 40, 44, 900), rect(8, 44, 36, 72), size)).toEqual({ left: 48, top: 44, bottom: 4 })
  expect(placeOffBar('right', rect(1396, 40, 1440, 864), rect(1404, 44, 1432, 72), size)).toEqual({ right: 48, top: 44, bottom: 40 })
})
