import { expect, it } from 'vitest'
import { fillsStrip, insertionBefore, revealedScrollLeft, stripFades, stripLayout, unseenTabCount } from '../src/client/ui/tab-strip.ts'

it('scrolls a tab into sight with 4 to spare on its left and 22 on its right, moving as little as it can', () => {
  // Out on the left: its left edge 4 from the strip's.
  expect(revealedScrollLeft({ scrollLeft: 100, width: 200, tabLeft: 40, tabWidth: 80 })).toBe(36)
  // Out on the right: its right edge 22 from the strip's, where the next tab peeks out.
  expect(revealedScrollLeft({ scrollLeft: 0, width: 200, tabLeft: 180, tabWidth: 80 })).toBe(82)
  // In sight with that room already: the strip stays.
  expect(revealedScrollLeft({ scrollLeft: 50, width: 200, tabLeft: 100, tabWidth: 80 })).toBe(50)
  // The first tab goes to the very start.
  expect(revealedScrollLeft({ scrollLeft: 30, width: 200, tabLeft: 2, tabWidth: 80 })).toBe(0)
  // A tab with no room around it in the strip shows flush, wherever the strip was.
  expect(revealedScrollLeft({ scrollLeft: 0, width: 200, tabLeft: 300, tabWidth: 190 })).toBe(300)
  expect(revealedScrollLeft({ scrollLeft: 400, width: 200, tabLeft: 300, tabWidth: 175 })).toBe(300)
  expect(revealedScrollLeft({ scrollLeft: 0, width: 200, tabLeft: 300, tabWidth: 174 })).toBe(296)
})

it('lets a tab fill the strip by itself once the room around it no longer fits', () => {
  expect(fillsStrip(174, 200)).toBe(false)
  expect(fillsStrip(175, 200)).toBe(true)
})

it('fades the right end while tabs go on past it, and the left once the strip is scrolled', () => {
  expect(stripFades({ left: 0, width: 200, contentWidth: 200 })).toEqual({ left: false, right: false })
  expect(stripFades({ left: 0, width: 200, contentWidth: 500 })).toEqual({ left: false, right: true })
  expect(stripFades({ left: 120, width: 200, contentWidth: 500 })).toEqual({ left: true, right: true })
  // Scrolled to the end, measured in fractions.
  expect(stripFades({ left: 299.6, width: 200, contentWidth: 500 })).toEqual({ left: true, right: false })
})

it('counts the tabs whose content is cut by the strip or lies under a fade, measured on the screen', () => {
  const strip = { left: 100, right: 400 }
  const tabs = [
    { left: 60, right: 160 }, // cut on the left
    { left: 125, right: 230 }, // starts 25 in, past the 20 of the left fade
    { left: 240, right: 372 }, // ends exactly where the right fade of 28 starts
    { left: 290, right: 380 }, // reaches into the right fade
  ]
  expect(unseenTabCount(strip, { left: true, right: true }, 1, tabs)).toBe(2)
  // Without fades only what the strip cuts counts.
  expect(unseenTabCount(strip, { left: false, right: false }, 1, tabs)).toBe(1)
  // A card drawn at half its size: the fades are half as wide on the screen.
  expect(unseenTabCount(strip, { left: true, right: true }, 0.5, [{ left: 111, right: 200 }, { left: 200, right: 386 }])).toBe(0)
  // A tab a fraction past the line still counts as seen.
  expect(unseenTabCount(strip, { left: true, right: true }, 1, [{ left: 119.6, right: 372.4 }])).toBe(0)
})

it('puts a dragged tab before the first other tab whose middle is right of the pointer, or at the end', () => {
  const others = [{ id: 'a', left: 0, width: 100 }, { id: 'b', left: 100, width: 100 }]
  expect(insertionBefore(others, 10)).toBe('a')
  expect(insertionBefore(others, 60)).toBe('b')
  expect(insertionBefore(others, 149)).toBe('b')
  expect(insertionBefore(others, 151)).toBeNull()
  expect(insertionBefore([], 0)).toBeNull()
})

it('uses the space left after the selected title and its marks at any tab count', () => {
  // The same room that fits two icons beside a plain title cannot fit them beside a running title.
  expect(stripLayout(146, 3, true, 90).overflow).toBe(false)
  expect(stripLayout(146, 3, true, 106).overflow).toBe(true)
  expect(stripLayout(173, 4, true, 90).overflow).toBe(true)
  expect(stripLayout(174, 4, true, 90).overflow).toBe(false)
  expect(stripLayout(118, 2, true, 90).overflow).toBe(false)
  expect(stripLayout(117, 2, true, 90).overflow).toBe(true)
})
