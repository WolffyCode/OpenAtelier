import { expect, it } from 'vitest'
import { revealedScrollLeft } from '../src/client/ui/tab-strip.ts'

it('scrolls a strip only as far as it takes to show the whole tab', () => {
  expect(revealedScrollLeft({ scrollLeft: 100, width: 200, tabLeft: 40, tabWidth: 80 })).toBe(40)
  expect(revealedScrollLeft({ scrollLeft: 0, width: 200, tabLeft: 180, tabWidth: 80 })).toBe(60)
  expect(revealedScrollLeft({ scrollLeft: 50, width: 200, tabLeft: 100, tabWidth: 80 })).toBe(50)
})
