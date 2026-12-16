import { expect, it } from 'vitest'
import { insertionBefore, revealedScrollLeft } from '../src/client/ui/tab-strip.ts'

it('scrolls a strip only as far as it takes to show the whole tab', () => {
  expect(revealedScrollLeft({ scrollLeft: 100, width: 200, tabLeft: 40, tabWidth: 80 })).toBe(40)
  expect(revealedScrollLeft({ scrollLeft: 0, width: 200, tabLeft: 180, tabWidth: 80 })).toBe(60)
  expect(revealedScrollLeft({ scrollLeft: 50, width: 200, tabLeft: 100, tabWidth: 80 })).toBe(50)
})

it('puts a dragged tab before the first other tab whose middle is right of the pointer, or at the end', () => {
  const others = [{ id: 'a', left: 0, width: 100 }, { id: 'b', left: 100, width: 100 }]
  expect(insertionBefore(others, 10)).toBe('a')
  expect(insertionBefore(others, 60)).toBe('b')
  expect(insertionBefore(others, 149)).toBe('b')
  expect(insertionBefore(others, 151)).toBeNull()
  expect(insertionBefore([], 0)).toBeNull()
})
