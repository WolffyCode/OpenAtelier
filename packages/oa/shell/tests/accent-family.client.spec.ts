// The accent family (主人 12-19): every canvas color's button keeps body text's contrast, its tone keeps it on the
// lightest ground, and the family is the table the design gives (画布UI设计/G1-底色 强调色).
import { expect, it } from 'vitest'
import { PROJECT_COLOR_NAMES } from '@openatelier/ui-brand/client/palette'
import { accentFamilyOf, contrastRatio } from '../src/client/accent-family.ts'
import { projectColorValue } from '../src/client/theme-tokens.ts'

const TEXT_CONTRAST = 4.5
const LIGHTEST_GROUND = '#26282c'
const DARK_WORDS = '#191a1c'

it('keeps 4.5:1 for the words on every canvas color\'s button and its hover, and for the tone on the lightest ground', () => {
  for (const name of PROJECT_COLOR_NAMES) {
    const family = accentFamilyOf(projectColorValue(name))
    expect(contrastRatio(family.fill, family.words), `${name} fill`).toBeGreaterThanOrEqual(TEXT_CONTRAST)
    expect(contrastRatio(family.fillHover, family.words), `${name} hover`).toBeGreaterThanOrEqual(TEXT_CONTRAST)
    expect(contrastRatio(family.tone, LIGHTEST_GROUND), `${name} tone`).toBeGreaterThanOrEqual(TEXT_CONTRAST)
    // Dark words read on the tone wherever it is a ground (an unread count, a check), whatever the canvas color.
    expect(contrastRatio(family.tone, DARK_WORDS), `${name} words on tone`).toBeGreaterThanOrEqual(TEXT_CONTRAST)
  }
})

it('gives each canvas color its family: the color itself where it keeps the contrast, light words only on blue, purple and rose', () => {
  const families = Object.fromEntries(PROJECT_COLOR_NAMES.map(name => [name, accentFamilyOf(projectColorValue(name))]))
  expect(families).toEqual({
    purple: { tone: '#ad73fb', fill: '#8b4fd4', fillHover: '#9155db', words: '#ffffff' },
    blue: { tone: '#528dff', fill: '#2a68e3', fillHover: '#306eea', words: '#ffffff' },
    teal: { tone: '#24a394', fill: '#24a394', fillHover: '#37b0a0', words: '#191a1c' },
    green: { tone: '#5fad65', fill: '#5fad65', fillHover: '#6bba71', words: '#191a1c' },
    orange: { tone: '#e08855', fill: '#e08855', fillHover: '#ee9461', words: '#191a1c' },
    rose: { tone: '#e164a5', fill: '#ba4083', fillHover: '#c2478a', words: '#ffffff' },
    gold: { tone: '#b08b14', fill: '#b08b14', fillHover: '#bd9729', words: '#191a1c' },
    lake: { tone: '#4399bf', fill: '#3b92b8', fillHover: '#499ec5', words: '#191a1c' },
    olive: { tone: '#a1a359', fill: '#a1a359', fillHover: '#adb065', words: '#191a1c' },
  })
})

it('measures WCAG contrast the same either way round', () => {
  expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21)
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21)
  expect(contrastRatio('#777777', '#777777')).toBe(1)
})

it('refuses a color that is not #rrggbb', () => {
  expect(() => accentFamilyOf('purple')).toThrow(/not #rrggbb/u)
})
