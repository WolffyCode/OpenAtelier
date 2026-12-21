// Cards draw their edge and shadow from the shell's tokens, which own the values; only the token names are checked here.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const css = readFileSync(join(import.meta.dirname, '../src/client/ui/Canvas.module.css'), 'utf8')

function declaration(selector: string, property: string): string {
  const body = new RegExp(`^${selector.replace(/[.[\]]/gu, '\\$&')} \\{([^}]*)\\}`, 'mu').exec(css)?.[1]
  if (body === undefined) throw new Error(`no rule for ${selector}`)
  const value = new RegExp(`^\\s*${property}:\\s*([^;]+);`, 'mu').exec(body)?.[1]
  if (value === undefined) throw new Error(`${selector} has no ${property}`)
  return value.trim()
}

it('gives a card its dark edge, and the focused one a grey edge under its line of light', () => {
  expect(declaration('.card', 'box-shadow')).toBe('0 0 0 1px var(--oa-card-ring), var(--oa-card-shadow)')
  expect(declaration('.card[data-focused]', 'box-shadow')).toBe('0 0 0 1px var(--oa-card-ring-focused), var(--oa-card-shadow-focus)')
})

it('takes the card\'s surface for the ground DSH\'s parts draw on inside it', () => {
  expect(declaration('.card', '--dsw-alias-bg-base')).toBe('var(--dsw-alias-bg-layer-1)')
})
