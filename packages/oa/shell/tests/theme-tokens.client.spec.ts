// The dark palette is One Dark Pro Flat's (主人 12-21): three steps of lightness, a fixed blue accent, the canvas's color
// on the focused card's edge alone; light values only have to stay valid.
import { expect, it } from 'vitest'
import { CANVAS_TONE_TOKEN } from '../src/client/canvas-tone.ts'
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

it('steps from the canvas and popups to a card to a bubble or a selected row, and writes in One Dark Pro\'s greys', () => {
  const canvas = ['--dsw-alias-bg-base', '--dsw-menu-surface-fill', '--oa-bg-field', '--dsw-specific-input-major', '--dsw-alias-markdown-code-block']
  const card = ['--dsw-alias-bg-layer-1', '--oa-card-strip', '--oa-card-head-bg', '--oa-notice-tail']
  const raised = ['--dsw-alias-bg-overlay', '--dsw-specific-bubble', '--dsw-alias-menu-hover', '--dsw-alias-bg-multi-select']
  for (const token of canvas) expect(dark(token), token).toBe('#21252b')
  for (const token of card) expect(dark(token), token).toBe('#282c34')
  for (const token of raised) expect(dark(token), token).toBe('#323842')
  expect(dark('--dsw-alias-label-primary')).toBe('#c7ccd6')
  expect(dark('--dsw-alias-label-secondary')).toBe('#969aa4')
  expect(dark('--dsw-alias-label-caption')).toBe('#717a87')
})

/** WCAG 2 relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** WCAG 2 contrast between two `#rrggbb` colors. */
function contrast(first: string | undefined, second: string | undefined): number {
  const [darker = 0, lighter = 0] = [luminance(first ?? ''), luminance(second ?? '')].toSorted((left, right) => left - right)
  return (lighter + 0.05) / (darker + 0.05)
}

it('keeps the accent one fixed blue with readable words on its button, and the faintest text over 3:1 on a card', () => {
  expect(dark('--oa-tone-primary')).toBe('#528bff')
  expect(dark('--oa-accent-fill')).toBe('#396fe0')
  expect(contrast(dark('--oa-accent-fill'), dark('--oa-fg-on-accent'))).toBeGreaterThanOrEqual(4.5)
  expect(contrast(dark('--dsw-alias-label-caption'), dark('--dsw-alias-bg-layer-1'))).toBeGreaterThan(3)
  const actions = ['--dsw-alias-brand-primary', '--dsw-alias-button-info-fill', '--dsw-alias-state-business-primary']
  for (const token of actions) expect(dark(token), token).toBe('var(--oa-accent-fill)')
  for (const token of ['--dsw-alias-button-primary-hover', '--dsw-alias-button-info-hover']) {
    expect(dark(token), token).toBe('var(--oa-accent-fill-hover)')
  }
  for (const token of ['--oa-focus-ring', '--oa-unread', '--oa-action-text']) expect(dark(token), token).toBe('var(--oa-tone-primary)')
})

it('draws only the focused or dragged card\'s edge in the canvas\'s color', () => {
  const usersOf = (used: string) => Object.keys(OPENATELIER_THEME_TOKENS).filter(token => dark(token)?.includes(`var(${used})`))
  expect(usersOf(CANVAS_TONE_TOKEN)).toEqual(['--oa-canvas-edge'])
  expect(usersOf('--oa-canvas-edge')).toEqual(['--oa-card-shadow-drag'])
})

it('takes over the code, diff, JSON and conversation colors DSH draws its parts in', () => {
  expect(dark('--shiki-token-keyword')).toBe('#c678dd')
  expect(dark('--shiki-token-string')).toBe('#98c379')
  expect(dark('--dsw-alias-file-diff-added-bg')).toBe('#364436')
  expect(dark('--dsw-alias-json-tree-property')).toBe('#e06c75')
  expect(dark('--oa-ansi-red')).toBe('#e05561')
  expect(Object.keys(OPENATELIER_THEME_TOKENS).filter(token => token.startsWith('--oa-ansi-'))).toHaveLength(16)
})

it('draws a menu\'s edge outside it, where the menu\'s own material does not cover it', () => {
  expect(dark('--dsw-alias-menu-shadow')).toBe('0 0 0 1px var(--oa-border-popup), var(--oa-shadow-popup)')
  expect(dark('--oa-border-popup')).toBe('#3a404b')
})

it('gives the composer its raised surface, field edge, soft danger text and glow spark', () => {
  expect(dark('--oa-bg-elev')).toBe('#2f343e')
  expect(dark('--oa-border-field')).toBe('#404754')
  expect(dark('--oa-danger-soft-fg')).toBe('color-mix(in srgb, var(--dsw-alias-state-error-primary) 62%, #ffffff)')
  expect(dark('--oa-glow-spark')).toBe('color-mix(in srgb, var(--oa-tone-primary) 25%, #ffffff)')
})

it('draws tooltips darker than the canvas, with a ring, their shadow, text, faint keys and a muted second line', () => {
  expect(dark('--dsw-alias-tooltip-bg')).toBe('#181a1f')
  expect(dark('--dsw-alias-tooltip-border')).toBe('#3a404b')
  expect(dark('--dsw-alias-tooltip-shadow')).toBe('0 4px 12px rgba(0, 0, 0, .4)')
  expect(dark('--dsw-alias-tooltip-label')).toBe('#c7ccd6')
  expect(dark('--dsw-alias-tooltip-key')).toBe('#8e939d')
  expect(dark('--dsw-alias-tooltip-detail')).toBe('#969aa4')
})

it('lists the code fonts in --font-mono order, Chinese after the system monospace faces', () => {
  expect(dark('--dsh-font-family-code-default')).toBe("'JetBrains Mono Var', 'JetBrains Mono', ui-monospace, Menlo, 'PingFang SC', monospace")
})

it('gives a card two layers of shadow and no glow, deeper while focused, with a ring while dragged or pinned', () => {
  expect(geometry(dark('--oa-card-shadow'))).toEqual(['0 2px 6px', '0 10px 24px -8px'])
  expect(geometry(dark('--oa-card-shadow-focus'))).toEqual(['0 4px 10px', '0 18px 40px -10px'])
  expect(geometry(dark('--oa-card-shadow-drag'))).toEqual(['0 0 0 1px', '0 8px 18px', '0 30px 56px -14px'])
  expect(layers(dark('--oa-card-shadow-pinned'))[0]).toBe('0 0 0 1px var(--oa-pinned-ring)')
  expect(dark('--oa-pinned-ring')).toBe('#4b5362')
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

it('refers only to tokens it defines', () => {
  const defined = new Set([...Object.keys(OPENATELIER_THEME_TOKENS), CANVAS_TONE_TOKEN])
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
