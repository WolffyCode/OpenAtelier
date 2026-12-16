// Cards and the zoom chip use the frozen spec's shadow tokens (令牌.css --card-shadow, --card-shadow-focus); the shell's
// palette owns their values, so only the token names and the focus ring are checked here.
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

it('gives cards and the zoom chip the frozen card shadow tokens and the focused card the selected ring', () => {
  expect(declaration('.card', 'box-shadow')).toBe('0 0 0 1px var(--dsw-alias-border-l1), var(--oa-card-shadow)')
  expect(declaration('.card[data-focused]', 'box-shadow')).toBe('0 0 0 1px var(--dsw-alias-border-selected), var(--oa-card-shadow-focus)')
  expect(declaration('.zoomChip', 'box-shadow')).toBe('0 0 0 1px var(--dsw-alias-border-l1), var(--oa-card-shadow)')
})
