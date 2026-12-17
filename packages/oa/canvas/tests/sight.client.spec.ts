/** Where a card is from the view (S12 5.1): the ninth of the screen its middle is toward, and whether it shows. */
import { expect, it } from 'vitest'
import { sightOf } from '../src/layout/sight.ts'

const view = { x: 0, y: 0, w: 900, h: 600 }
const card = (x: number, y: number) => ({ x, y, w: 100, h: 100 })

it('names the ninth of the view a card\'s middle is toward', () => {
  expect(sightOf(card(400, 250), view)).toEqual({ side: 'center', isOnScreen: true })
  expect(sightOf(card(50, 250), view).side).toBe('left')
  expect(sightOf(card(750, 20), view).side).toBe('top-right')
  expect(sightOf(card(400, 520), view).side).toBe('bottom')
})

it('keeps naming the side past the edges and says the card does not show', () => {
  expect(sightOf(card(1200, 250), view)).toEqual({ side: 'right', isOnScreen: false })
  expect(sightOf(card(-300, -400), view)).toEqual({ side: 'top-left', isOnScreen: false })
  expect(sightOf(card(850, 250), view)).toEqual({ side: 'right', isOnScreen: true })
})
