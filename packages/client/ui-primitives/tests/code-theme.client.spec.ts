// One Dark Pro Flat draws type names yellow, operators cyan, and properties, JSON keys, tags and Markdown headings red.
import { expect, it } from 'vitest'
import { codeScopeColor } from '../src/client/markdown/code-theme.ts'
import { highlightLines, subscribeGrammarLoaded } from '../src/client/markdown/highlight.ts'

/** The hue each run of a source is drawn in, by its text. */
async function hues(code: string, language: string): Promise<Map<string, string>> {
  let lines = highlightLines(code, language)
  if (lines === undefined) {
    await new Promise<void>((resolve) => {
      const stop = subscribeGrammarLoaded(() => {
        lines = highlightLines(code, language)
        if (lines === undefined) return
        stop()
        resolve()
      })
    })
  }
  const runs = (lines ?? []).flat()
  return new Map(runs.map(run => [run.text.trim(), String(run.style.color).replace('var(--dsw-code-', '').replace(')', '')]))
}

it.each([
  ['typescript', 'export function sum(list: Item[]) { return list.length + 1 }', { 'export': 'purple', 'sum': 'blue', 'Item': 'yellow', 'length': 'red', '+': 'cyan', '1': 'orange' }],
  ['json', '{ "name": "tree", "size": 3 }', { 'name': 'red', '"tree"': 'green', '3': 'orange' }],
  ['html', '<a href="/x">x</a>', { 'a': 'red', 'href': 'orange' }],
  ['markdown', '# Tree', { '# Tree': 'red' }],
])('colors %s as the theme does', async (language, code, expected) => {
  const found = await hues(code, language)
  const drawn = Object.keys(expected).map(text => [text, found.get(text) ?? found.get(`"${text}"`)])
  expect(Object.fromEntries(drawn)).toEqual(expected)
})

it('gives an editor without TextMate grammars the same colors by scope', () => {
  expect(codeScopeColor('entity.name.type')).toBe('var(--dsw-code-yellow)')
  expect(codeScopeColor('entity.name.function')).toBe('var(--dsw-code-blue)')
  expect(codeScopeColor('no.such.scope')).toBe('var(--dsw-code-foreground)')
})
