/** The palette (G1, S8, 卡片实现规格 3.1): ten names, their CSS variables, and graphite for a name outside it. */
import { expect, it } from 'vitest'
import { PALETTE_NAMES, paletteToken, paletteVar } from '../src/client/palette.ts'

it('names ten hues and draws each through its own variable', () => {
  expect(PALETTE_NAMES).toHaveLength(10)
  expect(paletteToken('lime-deep')).toBe('--oa-hue-lime-deep')
  expect(paletteVar('sky')).toBe('var(--oa-hue-sky)')
})

it('draws a name outside the palette in graphite', () => {
  expect(paletteVar('teal')).toBe('var(--oa-hue-graphite)')
  expect(paletteVar('')).toBe('var(--oa-hue-graphite)')
})
