import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/ShellFrame.module.css', import.meta.url), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//gu, '')
/** Every rule of the stylesheet: its selector list, one line, and its body. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map(([, selector, body]) => ({ selector: (selector ?? '').trim().replaceAll(/\s+/gu, ' '), body: body ?? '' }))
const rule = (selector: string) => rules.find(entry => entry.selector === selector)?.body

it('keeps the top row 40 high from the window buttons to 8 short of the right edge (S11 1.2)', () => {
  const top = rule('.topRow')
  expect(top).toContain('top: 0;')
  expect(top).toContain('left: 84px;')
  expect(top).toContain('right: 8px;')
  expect(top).toContain('height: 40px;')
})

it('draws the bars without a fill or a line, the buttons straight on the canvas (S11 1.3)', () => {
  const bars = rules.filter(entry => /\.(?:topRow|bar)\b/u.test(entry.selector))
  expect(bars.length).toBeGreaterThan(0)
  for (const bar of bars) expect(bar.body, bar.selector).not.toMatch(/^\s*(?:background|box-shadow|border)[\w-]*\s*:/mu)
})

it('makes the side bars 44 wide under the top row and the bottom bar 36 high', () => {
  const sides = rule(".bar[data-oa-bar='left'], .bar[data-oa-bar='right']")
  expect(sides).toContain('width: 44px;')
  expect(sides).toContain('top: 40px;')
  expect(rule(".bar[data-oa-bar='bottom']")).toContain('height: 36px;')
})
