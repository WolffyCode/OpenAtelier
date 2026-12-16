import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync(new URL('../src/client/ShellFrame.module.css', import.meta.url), 'utf8')
const island = css.match(/\.island\s*\{([^}]*)\}/u)?.[1]

it('gives the whole island the card surface, outer ring and card shadow', () => {
  expect(island).toContain('background: var(--dsw-alias-bg-layer-1)')
  expect(island).toContain('box-shadow: 0 0 0 1px var(--dsw-alias-border-l1), var(--oa-card-shadow);')
})

it('keeps the controls on one rounded strip beside the window buttons', () => {
  expect(island).toContain('left: 76px;')
  expect(island).toContain('top: 8px;')
  expect(island).toContain('height: 36px;')
  expect(island).toContain('border-radius: 10px;')
  expect(island).toContain('gap: 2px;')
  expect(island).toContain('padding: 0 4px 0 2px;')
})
