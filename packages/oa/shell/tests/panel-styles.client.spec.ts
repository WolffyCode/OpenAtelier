/** A panel off a bar button is drawn once, by the shell, in the material of a card (S11 1.5, 2.7). */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/ShellFrame.module.css', import.meta.url), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//gu, '')
/** Every rule of the stylesheet: its selector list, one line, and its body. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map(([, selector, body]) => ({ selector: (selector ?? '').trim().replaceAll(/\s+/gu, ' '), body: body ?? '' }))
const rule = (selector: string) => rules.find(entry => entry.selector === selector)?.body

it('draws a panel 392 wide and rounded 10 in the card fill with the floating shadow, the card rim on top', () => {
  const panel = rule('.overlay :global([data-oa-bar-panel])')
  expect(panel).toContain('width: 392px;')
  expect(panel).toContain('border-radius: 10px;')
  expect(panel).toContain('background: var(--dsw-alias-bg-layer-1);')
  expect(panel).toContain('box-shadow: var(--oa-shadow-float);')
  expect(rule('.overlay :global([data-oa-bar-panel])::after')).toContain('box-shadow: var(--oa-card-rim);')
})

it('draws its head 40 high in the card head fill with a line under it, the buttons 26 × 26', () => {
  const head = rule('.overlay :global([data-oa-bar-panel-head])')
  expect(head).toContain('height: 40px;')
  // 40 with its line under it, as the drawing counts it.
  expect(head).toContain('box-sizing: border-box;')
  expect(head).toContain('background: var(--oa-card-head-bg);')
  expect(head).toContain('border-bottom: 1px solid var(--oa-border);')
  const button = rule('.overlay :global([data-oa-bar-panel-head]) button')
  expect(button).toContain('width: 26px;')
  expect(button).toContain('height: 26px;')
})
