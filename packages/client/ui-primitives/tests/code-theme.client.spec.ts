// One Dark Pro Flat draws type names yellow, operators cyan, and properties, JSON keys, tags and Markdown headings red.
import { expect, it } from 'vitest'
import { codeScopeColor, codeThemeSurface, drawnCodeTheme, highlightLines, highlightToHtml, StreamingHighlightSession, subscribeGrammarLoaded } from '../src/client/markdown/highlight.ts'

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

it('draws in the default theme until the one asked for has loaded, then in its own colors on its own background', async () => {
  const code = 'const size = 1 // one'
  const colorsOf = (theme?: 'github-dark') => highlightLines(code, 'typescript', theme)?.flat().map(run => run.style.color)
  const loaded = new Promise<void>((resolve) => {
    const stop = subscribeGrammarLoaded(() => {
      if (drawnCodeTheme('github-dark') !== 'github-dark') return
      stop()
      resolve()
    })
  })
  expect(drawnCodeTheme('github-dark')).toBe('one-dark-pro-flat')
  expect(colorsOf('github-dark')).toEqual(colorsOf())
  await loaded
  expect(colorsOf('github-dark')).toContain('#F97583')
  expect(colorsOf()).toContain('var(--dsw-code-purple)')
  expect(codeThemeSurface('github-dark')).toEqual({ background: '#24292e', foreground: '#e1e4e8' })
  expect(highlightToHtml(code, 'typescript', 'github-dark')).toContain('background-color:#24292e')
  expect(codeScopeColor('comment', 'github-dark').toLowerCase()).toBe('#6a737d')
  expect(codeScopeColor('no.such.scope', 'github-dark')).toBe('#e1e4e8')
})

it('starts a growing block over when its theme changes', () => {
  const session = new StreamingHighlightSession()
  const before = session.updateFrame('const a = 1\nconst b', 'typescript')
  const after = session.updateFrame('const a = 1\nconst b = 2', 'typescript', 'github-dark')
  expect(after?.generation).not.toBe(before?.generation)
  expect(after?.appended[0]?.[0]?.style.color).toBe('#F97583')
})
