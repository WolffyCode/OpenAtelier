// Card shadows follow the frozen spec (画布UI设计/整窗画布.html :27–:28, .card :257–:258, .zoomchip :179): token names
// and shadow geometry are checked; colors follow the theme and are not.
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

/** The offsets, blur and spread of each shadow layer, without its color. */
function geometry(shadow: string): string[] {
  return shadow.split(/,\s*(?![^()]*\))/u).map(layer => layer.replace(/rgba?\([^)]*\)|var\([^)]*\)/gu, '').trim())
}

it('gives cards and the zoom chip the frozen card shadow tokens', () => {
  expect(geometry(declaration('.stage', '--card-shadow'))).toEqual(['0 1px 2px', '0 10px 28px -10px'])
  expect(geometry(declaration('.stage', '--card-shadow-focus'))).toEqual(['0 1px 2px', '0 18px 44px -14px'])
  expect(declaration('.card', 'box-shadow')).toMatch(/^0 0 0 1px var\(--[\w-]+\), var\(--card-shadow\)$/u)
  expect(declaration('.card[data-focused]', 'box-shadow')).toMatch(/^0 0 0 1px var\(--[\w-]+\), var\(--card-shadow-focus\)$/u)
  expect(declaration('.zoomChip', 'box-shadow')).toMatch(/^0 0 0 1px var\(--[\w-]+\), var\(--card-shadow\)$/u)
})
