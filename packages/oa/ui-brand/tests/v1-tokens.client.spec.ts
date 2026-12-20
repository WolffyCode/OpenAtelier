// @vitest-environment jsdom
/** v1's token table: one class, and the --v-* names the composer and the conversation tree draw with. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { V1_TOKENS_CLASS } from '../src/client/v1-tokens.ts'

const sheet = readFileSync(join(import.meta.dirname, '../src/client/V1Tokens.module.css'), 'utf8')

/** @returns the --v-* names the sheet defines. */
function definedNames(): string[] {
  return [...sheet.matchAll(/^\s*(--v-[a-z0-9-]+):/gmu)].map(match => match[1] ?? '')
}

it('exports the one class that carries the table', () => {
  expect(V1_TOKENS_CLASS).toEqual(expect.any(String))
  expect(V1_TOKENS_CLASS).not.toBe('')
})

it('defines every name the composer and the conversation tree draw with, once each, from the shell palette', () => {
  const names = definedNames()
  expect(new Set(names).size).toBe(names.length)
  expect(names).toEqual(expect.arrayContaining([
    '--v-fg', '--v-fg-muted', '--v-fg-xmuted', '--v-wash-2', '--v-island', '--v-field', '--v-card-border', '--v-accent',
    '--v-danger-soft-fg', '--v-glow-spark', '--v-icon', '--v-select', '--v-on-select', '--v-focus-line',
    '--v-selected-focus', '--v-warning-soft', '--v-warning-soft-fg', '--v-st-needs', '--v-st-failed', '--v-st-running',
    '--v-st-unseen',
  ]))
  expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu)
})
