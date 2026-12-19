// The dark palette carries G1's final values (画布UI设计/工具/令牌.css, G1-底色/底色定稿.html token tables); light values
// only have to stay valid.
import { expect, it } from 'vitest'
import { OPENATELIER_THEME_TOKENS } from '../src/client/theme-tokens.ts'

/** Chromium draws a blurred, offset shadow above 72px in tiles with straight seams (S2, measured 12-16). */
const MAX_SHADOW_BLUR_PX = 72

function dark(token: string): string | undefined {
  return OPENATELIER_THEME_TOKENS[token]?.dark
}

/** The layers of a shadow list, split at the commas between layers. */
function layers(shadow: string | undefined): string[] {
  return (shadow ?? '').split(/,\s*(?![^()]*\))/u).map(layer => layer.trim())
}

/** The offsets, blur and spread of each shadow layer, without its color. */
function geometry(shadow: string | undefined): string[] {
  return layers(shadow).map(layer => layer.replace(/rgba?\([^)]*\)|#[0-9a-f]+/gu, '').trim())
}

it('paints the canvas, cards, popups, text and the aurora purple tone with the G1 tokens (plan 甲)', () => {
  expect(dark('--dsw-alias-bg-base')).toBe('#26282c')
  expect(dark('--dsw-alias-bg-layer-1')).toBe('#191a1c')
  expect(dark('--dsw-alias-bg-layer-2')).toBe('#26282c')
  expect(dark('--dsw-alias-label-primary')).toBe('#dfe1e5')
  expect(dark('--dsw-alias-label-secondary')).toBe('#9fa2a8')
  expect(dark('--dsw-alias-brand-primary')).toBe('#7a5cf0')
  expect(dark('--dsw-alias-border-selected')).toBe('rgba(155, 124, 255, .88)')
  expect(dark('--dsw-alias-bg-multi-select')).toBe('#3a3170')
  expect(dark('--dsw-alias-link')).toBe('#71a1fe')
  expect(dark('--oa-canvas-dot')).toBe('rgba(255, 255, 255, .09)')
  expect(dark('--oa-tab-selected-fill')).toBe('#2c2752')
  expect([dark('--oa-zoom-pill-bg'), dark('--oa-zoom-pill-bg-hover')]).toEqual(['rgba(255, 255, 255, .06)', 'rgba(255, 255, 255, .11)'])
  expect(dark('--oa-tab-selected-stroke')).toBe('#4a3f96')
  expect(dark('--oa-tone-primary')).toBe('#9b7cff')
  expect(dark('--oa-tone-secondary')).toBe('#3dd6c3')
  expect(dark('--oa-guide')).toBe('var(--oa-tone-secondary)')
  expect(dark('--oa-kind-chat')).toBe('var(--oa-hue-sky)')
  expect(dark('--oa-project-color-7')).toBe('#955ae0')
})

it('draws tooltips as the shared .tip: tooltip fill and ring, its shadow, text, faint keys and a muted second line', () => {
  expect(dark('--dsw-alias-tooltip-bg')).toBe('#33353b')
  expect(dark('--dsw-alias-tooltip-border')).toBe('#33353b')
  expect(dark('--dsw-alias-tooltip-shadow')).toBe('0 4px 12px rgba(0, 0, 0, .4)')
  expect(dark('--dsw-alias-tooltip-label')).toBe('#d1d3d9')
  expect(dark('--dsw-alias-tooltip-key')).toBe('#6f737a')
  expect(dark('--dsw-alias-tooltip-detail')).toBe('#8c8f95')
})

it('lists the code fonts in --font-mono order, Chinese after the system monospace faces', () => {
  expect(dark('--dsh-font-family-code-default')).toBe("'JetBrains Mono Var', 'JetBrains Mono', ui-monospace, Menlo, 'PingFang SC', monospace")
})

it('keeps the four card shadows of S2: normal, focus, dragged, pinned', () => {
  expect(geometry(dark('--oa-card-shadow'))).toEqual(['0 1px 0', '0 2px 6px', '0 12px 24px -6px', '0 32px 64px -14px'])
  expect(geometry(dark('--oa-card-shadow-focus'))).toEqual(['0 0 0 4px', '0 0 40px -6px', '0 1px 0', '0 14px 28px -6px', '0 38px 72px -14px'])
  expect(layers(dark('--oa-card-shadow-drag'))).toHaveLength(7)
  expect(layers(dark('--oa-card-shadow-pinned'))[0]).toBe('0 0 0 1px rgba(155, 124, 255, .42)')
})

it('blurs no shadow layer beyond 72px', () => {
  const shadows = Object.entries(OPENATELIER_THEME_TOKENS).filter(([token]) => /shadow/u.test(token))
  for (const [token, modes] of shadows) {
    for (const layer of layers(modes.dark)) {
      const lengths = layer.replace(/inset|rgba?\([^)]*\)|#[0-9a-f]+/gu, '').trim().split(/\s+/u)
      const blur = Number.parseFloat(lengths[2] ?? '0')
      expect(blur, `${token}: ${layer}`).toBeLessThanOrEqual(MAX_SHADOW_BLUR_PX)
    }
  }
})

it('refers only to tokens it defines', () => {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) {
    for (const [, name] of modes.dark.matchAll(/var\((--oa-[\w-]+)\)/gu)) {
      expect(OPENATELIER_THEME_TOKENS[name ?? ''], `${token} uses ${String(name)}`).toBeDefined()
    }
  }
})

it('gives every token a light value too', () => {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) {
    expect(modes.light, token).not.toBe('')
    expect(modes.dark, token).not.toBe('')
  }
})
