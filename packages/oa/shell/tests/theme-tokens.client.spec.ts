// The dark palette carries G1's final values (画布UI设计/工具/令牌.css, G1-底色/底色定稿.html token tables); light values
// only have to stay valid.
import { expect, it } from 'vitest'
import { ACCENT_TOKENS } from '../src/client/accent.ts'
import { OPENATELIER_THEME_TOKENS } from '../src/client/theme-tokens.ts'

/** Chromium draws a blurred, offset shadow above 72px in tiles with straight seams (S2, measured 12-16). */
const MAX_SHADOW_BLUR_PX = 72

function dark(token: string): string | undefined {
  return OPENATELIER_THEME_TOKENS[token]?.dark
}

/** The layers of a shadow list, split at the commas between layers. */
function layers(shadow: string | undefined): string[] {
  return (shadow ?? '').split(/,\s*(?=(?:inset )?-?\d+(?:px)?\s)/u).map(layer => layer.trim())
}

/** The offsets, blur and spread of each shadow layer, without its color. */
function geometry(shadow: string | undefined): string[] {
  return layers(shadow).map(layer => layer.split(/\s+(?:rgba?\(|color-mix\(|var\(|#)/u)[0] ?? '')
}

it('paints the canvas, cards, popups, text and the canvas accent with the G1 tokens (plan 甲)', () => {
  expect(dark('--dsw-alias-bg-base')).toBe('#26282c')
  expect(dark('--dsw-alias-bg-layer-1')).toBe('#191a1c')
  expect(dark('--dsw-alias-bg-layer-2')).toBe('#26282c')
  expect(dark('--dsw-alias-label-primary')).toBe('#dfe1e5')
  expect(dark('--dsw-alias-label-secondary')).toBe('#9fa2a8')
  expect(dark('--dsw-alias-brand-primary')).toBe('var(--oa-accent-fill)')
  expect(dark('--dsw-alias-border-selected')).toBe('color-mix(in srgb, var(--oa-tone-primary) 88%, transparent)')
  expect(dark('--dsw-alias-bg-multi-select')).toBe('color-mix(in srgb, var(--oa-tone-primary) 33%, #191a1c)')
  expect(dark('--dsw-alias-link')).toBe('#71a1fe')
  expect(dark('--oa-canvas-dot')).toBe('rgba(255, 255, 255, .09)')
  expect(dark('--oa-tab-selected-fill')).toBe('color-mix(in srgb, var(--oa-tone-primary) 21%, #191a1c)')
  expect([dark('--oa-zoom-pill-bg'), dark('--oa-zoom-pill-bg-hover')]).toEqual(['rgba(255, 255, 255, .06)', 'rgba(255, 255, 255, .11)'])
  expect(dark('--oa-tab-selected-stroke')).toBe('color-mix(in srgb, var(--oa-tone-primary) 48%, #191a1c)')
  expect(dark('--oa-pinned-ring')).toBe('#9b7cff')
  expect(dark('--oa-tone-secondary')).toBe('#3dd6c3')
  expect(dark('--oa-guide')).toBe('var(--oa-tone-secondary)')
  expect(dark('--oa-kind-chat')).toBe('var(--oa-hue-sky)')
  expect(dark('--oa-project-color-7')).toBe('#955ae0')
})

/** Two #rrggbb colours mixed in srgb the way color-mix does; `firstShare` is the first colour's share, channels round to a byte. */
function mixHex(first: string, second: string, firstShare: number): string {
  const channels = (hex: string): number[] => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16))
  const secondChannels = channels(second)
  const mixed = channels(first).map((value, index) => Math.round(value * firstShare + (secondChannels[index] ?? 0) * (1 - firstShare)))
  return `#${mixed.map(value => value.toString(16).padStart(2, '0')).join('')}`
}

it('gives the composer its raised surface, field edge, soft danger text and glow spark from the shell palette (令牌.css)', () => {
  expect(dark('--oa-bg-elev')).toBe('color-mix(in srgb, var(--dsw-alias-bg-layer-2) 65%, var(--dsw-alias-bg-layer-1))')
  expect(mixHex(dark('--dsw-alias-bg-layer-2') ?? '', dark('--dsw-alias-bg-layer-1') ?? '', 0.65)).toBe('#212326')
  expect(dark('--oa-border-field')).toBe('var(--oa-border-popup)')
  expect(dark('--oa-border-popup')).toBe('#33353b')
  expect(dark('--oa-danger-soft-fg')).toBe('color-mix(in srgb, var(--dsw-alias-state-error-primary) 62%, #ffffff)')
  expect(dark('--oa-glow-spark')).toBe('color-mix(in srgb, var(--oa-tone-primary) 25%, #ffffff)')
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
  expect(layers(dark('--oa-card-shadow-pinned'))[0]).toBe('0 0 0 1px color-mix(in srgb, var(--oa-pinned-ring) 42%, transparent)')
})

it('blurs no shadow layer beyond 72px', () => {
  const shadows = Object.entries(OPENATELIER_THEME_TOKENS).filter(([token]) => /shadow/u.test(token))
  for (const [token, modes] of shadows) {
    for (const layer of geometry(modes.dark)) {
      const lengths = layer.replace(/^inset/u, '').trim().split(/\s+/u)
      const blur = Number.parseFloat(lengths[2] ?? '0')
      expect(blur, `${token}: ${layer}`).toBeLessThanOrEqual(MAX_SHADOW_BLUR_PX)
    }
  }
})

it('derives actions, selections, focus and notices from the current accent', () => {
  for (const token of Object.values(ACCENT_TOKENS)) expect(dark(token)).toBeUndefined()
  const actions = ['--dsw-alias-brand-primary', '--dsw-alias-button-info-fill', '--dsw-alias-state-business-primary']
  for (const token of actions) expect(dark(token), token).toBe('var(--oa-accent-fill)')
  for (const token of ['--dsw-alias-button-primary-hover', '--dsw-alias-button-info-hover']) {
    expect(dark(token), token).toBe('var(--oa-accent-fill-hover)')
  }
  expect(dark('--dsw-alias-label-primary-foreground')).toBe('var(--oa-fg-on-accent)')
  const tinted = [
    '--dsw-alias-trajectory-accent', '--dsw-alias-border-selected', '--dsw-alias-appearance-selected-fill',
    '--dsw-alias-appearance-selected-border', '--dsw-alias-bg-multi-select', '--dsw-alias-menu-hover',
    '--oa-tab-selected-fill', '--oa-tab-selected-stroke', '--oa-fg-on-selected', '--oa-fg-on-selected-muted',
    '--oa-card-shadow-focus', '--oa-card-rim-focus', '--oa-card-shadow-drag', '--oa-unread', '--oa-action-text',
    '--oa-focus-ring', '--oa-notice-bg', '--oa-notice-ring',
  ]
  for (const token of tinted) {
    const value = dark(token) ?? ''
    expect(value, token).toContain('var(--oa-tone-primary)')
    // The neutral grounds, white highlights and black shadow layers stay fixed.
    const accent = value.replace(/#191a1c|#ffffff|#111214|rgba\(0, 0, 0, [^)]*\)/gu, '')
    expect(accent, token).not.toMatch(/#|rgba?\(|hsla?\(|oklch\(/iu)
  }
})

it('refers only to tokens it defines', () => {
  const defined = new Set([...Object.keys(OPENATELIER_THEME_TOKENS), ...Object.values(ACCENT_TOKENS)])
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) {
    for (const [, name] of modes.dark.matchAll(/var\((--oa-[\w-]+)\)/gu)) {
      expect(defined.has(name ?? ''), `${token} uses ${String(name)}`).toBe(true)
    }
  }
})

it('gives every token a light value too', () => {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) {
    expect(modes.light, token).not.toBe('')
    expect(modes.dark, token).not.toBe('')
  }
})
