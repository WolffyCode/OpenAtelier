// The dark palette carries the frozen spec's values (画布UI设计/工具/令牌.css); light values only have to stay valid.
import { expect, it } from 'vitest'
import { OPENATELIER_THEME_TOKENS } from '../src/client/theme-tokens.ts'

function dark(token: string): string | undefined {
  return OPENATELIER_THEME_TOKENS[token]?.dark
}

/** The offsets, blur and spread of each shadow layer, without its color. */
function geometry(shadow: string | undefined): string[] {
  return (shadow ?? '').split(/,\s*(?![^()]*\))/u).map(layer => layer.replace(/rgba?\([^)]*\)/gu, '').trim())
}

it('paints the canvas, cards, popups, text and accent with the spec tokens', () => {
  expect(dark('--dsw-alias-bg-base')).toBe('#131416')
  expect(dark('--dsw-alias-bg-layer-1')).toBe('#1e1f22')
  expect(dark('--dsw-alias-bg-layer-2')).toBe('#26282c')
  expect(dark('--dsw-alias-label-primary')).toBe('#dfe1e5')
  expect(dark('--dsw-alias-label-secondary')).toBe('#9fa2a8')
  expect(dark('--dsw-alias-brand-primary')).toBe('#3871e1')
  expect(dark('--dsw-alias-border-selected')).toBe('rgba(84, 138, 247, 0.7)')
  expect(dark('--oa-canvas-dot')).toBe('rgba(255, 255, 255, 0.075)')
  expect(dark('--oa-tab-selected-fill')).toBe('#233558')
  expect(dark('--oa-tab-selected-stroke')).toBe('#2e4d89')
})

it('keeps the spec card shadow geometry', () => {
  expect(geometry(dark('--oa-card-shadow'))).toEqual(['0 1px 2px', '0 10px 28px -10px'])
  expect(geometry(dark('--oa-card-shadow-focus'))).toEqual(['0 1px 2px', '0 18px 44px -14px'])
})

it('gives every token a light value too', () => {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) {
    expect(modes.light, token).not.toBe('')
    expect(modes.dark, token).not.toBe('')
  }
})
