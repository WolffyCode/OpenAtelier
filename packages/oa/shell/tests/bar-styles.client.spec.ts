import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/Bars.module.css', import.meta.url), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//gu, '')
/** Every rule of the stylesheet: its selector list, one line, and its body. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map(([, selector, body]) => ({ selector: (selector ?? '').trim().replaceAll(/\s+/gu, ' '), body: body ?? '' }))
const rule = (selector: string) => rules.find(entry => entry.selector === selector)?.body

it('keeps the top row 40 high from the window buttons, or the left in full screen, to 8 short of the right edge (S11 1.2, S15 五)', () => {
  const top = rule('.topRow')
  expect(top).toContain('top: 0;')
  expect(top).toContain('left: var(--oa-top-row-start);')
  expect(top).toContain('right: 8px;')
  expect(top).toContain('height: 40px;')
  expect(rule(':global(html)')).toContain('--oa-top-row-start: 84px;')
  expect(rule(':global(html[data-fullscreen])')).toContain('--oa-top-row-start: 12px;')
})

it('draws the bars without a fill or a line, the buttons straight on the canvas (S11 1.3)', () => {
  // The bars themselves, not the icon buttons on them, which are pressed and hovered.
  const isBar = (selector: string) => /\.(?:topRow|bar)\b/u.test(selector) && !selector.includes('data-oa-bar-icon-button')
  const bars = rules.filter(entry => isBar(entry.selector))
  expect(bars.length).toBeGreaterThan(0)
  for (const bar of bars) expect(bar.body, bar.selector).not.toMatch(/^\s*(?:background|box-shadow|border)[\w-]*\s*:/mu)
})

it('draws an icon button on a bar 28 × 28 and rounded 6, pressed and ringed in the accent while what it opened shows (S11 1.2)', () => {
  // The top bar is laid in the top row: the same look holds there.
  const button = rule('.bar :global([data-oa-bar-icon-button]), .topRow :global([data-oa-bar-icon-button])')
  expect(button).toContain('width: var(--v-bar-button-size);')
  expect(button).toContain('height: var(--v-bar-button-size);')
  expect(button).toContain('border-radius: 6px;')
  expect(rule(".bar :global([data-oa-bar-icon-button][aria-pressed='true']), .topRow :global([data-oa-bar-icon-button][aria-pressed='true'])")).toContain('box-shadow: inset 0 0 0 1px var(--oa-tone-primary);')
})

it('hides the bars without drawing anything in their place, but what a button keeps shown (S11 1.4 第 8 条)', () => {
  // Set aside for a card filling the window, the top row goes whole, the canvas button too (卡片实现规格 7).
  const hidden = rule([
    '.bar[data-oa-hidden]', '.topRow[data-oa-hidden] .unit', '.topRow[data-oa-hidden] [data-oa-bar-divider]',
    '.topRow[data-oa-hidden] [data-oa-bar-overflow]', '.topRow[data-oa-aside]',
  ].join(', '))
  expect(hidden?.trim()).toBe('visibility: hidden;')
  expect(rule('[data-oa-hidden] :global([data-oa-bar-shown-while-hidden])')?.trim()).toBe('visibility: visible;')
  expect(css).not.toMatch(/peek/u)
})

it('makes the side bars 44 wide under the top row and the bottom bar 36 high', () => {
  const sides = rule('.bar.left, .bar.right')
  expect(sides).toContain('width: 44px;')
  expect(sides).toContain('top: 40px;')
  expect(rule('.bar.bottom')).toContain('height: 36px;')
})
