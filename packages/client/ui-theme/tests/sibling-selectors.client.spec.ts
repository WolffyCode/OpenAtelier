/**
 * Sibling combinators in package stylesheets. When the part a `+` or `~` leads to has no class, attribute or id, Chromium
 * cannot tell which later siblings such a rule may reach, so every node inserted or removed anywhere restyles all the
 * siblings after it, and their whole subtrees. On a canvas of cards that is every chat after the card a drag shows or a
 * merge removes (OpenAtelier 0313: 3094 elements restyled on the first move of a drag between two 20-turn chats). A tag
 * is no better: `div + div` restyled every div after the inserted node.
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { packageStylesheets } from './stylesheet-scan.ts'

/** Split at top-level occurrences of the characters, outside brackets, parentheses and strings. */
function splitTopLevel(text: string, separators: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | undefined
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (quote !== undefined) {
      if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth -= 1
    else if (depth === 0 && separators.includes(char)) {
      parts.push(text.slice(start, index))
      parts.push(char)
      start = index + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

/** Arguments of each functional pseudo-class of a compound, by its name. */
function functionalArguments(compound: string): Array<{ name: string; body: string }> {
  const found: Array<{ name: string; body: string }> = []
  for (const match of compound.matchAll(/:([\w-]+)\(/g)) {
    let depth = 1
    let index = match.index + match[0].length
    for (; index < compound.length && depth > 0; index += 1) {
      if (compound[index] === '(') depth += 1
      else if (compound[index] === ')') depth -= 1
    }
    found.push({ name: match[1] ?? '', body: compound.slice(match.index + match[0].length, index - 1) })
  }
  return found
}

/**
 * Whether a compound selector names what it matches by a class, an attribute or an id: outside `:not()`, or in every
 * argument of an `:is()` or `:where()`.
 */
export function hasFeature(compound: string): boolean {
  const functions = functionalArguments(compound)
  let outside = compound
  for (const { name, body } of functions) outside = outside.replace(`:${name}(${body})`, '')
  if (/[.#[]/.test(outside.replace(/:global\(/g, ''))) return true
  return functions.some(({ name, body }) => {
    if (name !== 'is' && name !== 'where' && name !== 'global') return false
    return splitTopLevel(body, ',').filter((_, index) => index % 2 === 0).every(argument => compoundsOf(argument).every(hasFeature))
  })
}

/** The compounds of a complex selector, left to right, without the combinators between them. */
function compoundsOf(selector: string): string[] {
  return splitTopLevel(selector.trim().replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' '), ' >+~').filter((_, index) => index % 2 === 0)
}

/**
 * The parts of a selector that a sibling combinator leads to and that name nothing by a class, attribute or id.
 * @param selector - one complex selector.
 * @returns those parts, as written.
 */
export function weakSiblingTargets(selector: string): string[] {
  const parts = splitTopLevel(selector.trim().replace(/\s*([>+~])\s*/g, '$1').replace(/\s+/g, ' '), ' >+~')
  const weak: string[] = []
  for (let index = 1; index < parts.length; index += 2) {
    const combinator = parts[index]
    const target = parts[index + 1] ?? ''
    // The part a pseudo-element hangs on: `a + ::before` is `a + *::before`.
    if ((combinator === '+' || combinator === '~') && !hasFeature(target.replace(/::[\w-]+(\([^)]*\))?/g, ''))) weak.push(target)
  }
  for (const { name, body } of functionalArguments(selector)) {
    // `:nth-child(n + 2 of S)`: the `+` is the An+B count; only S is a selector.
    const selectors = name.startsWith('nth-') ? body.split(/\bof\b/).slice(1).join('of') : body
    for (const argument of splitTopLevel(selectors, ',').filter((_, index) => index % 2 === 0)) weak.push(...weakSiblingTargets(argument))
  }
  return weak
}

/** Every selector of a stylesheet, with the line it starts on. */
function selectorsOf(css: string): Array<{ line: number; selector: string }> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
  const found: Array<{ line: number; selector: string }> = []
  for (const match of text.matchAll(/([^{};]+)\{/g)) {
    const prelude = match[1] ?? ''
    if (prelude.trim().startsWith('@')) continue
    const line = text.slice(0, match.index + prelude.search(/\S/)).split('\n').length
    for (const selector of splitTopLevel(prelude, ',').filter((_, index) => index % 2 === 0)) found.push({ line, selector: selector.trim() })
  }
  return found
}

it('tells a sibling combinator leading to a part without a class, attribute or id', () => {
  for (const selector of ['.list > * + *', '.copy p + p', '.a ~ :not([hidden])', '.source > * + ::before', '.a + :is(div, .b)', '.a + p .b']) {
    expect(weakSiblingTargets(selector), selector).not.toEqual([])
  }
  for (const selector of [
    '.list > :not(:first-child)', '.a + .b', '.a ~ [data-x]:not([hidden])', '.a + :is(.b, [c])', '.a .b', ':is(.a, .b) + .c::before',
    ':global(.md) + .p', '.x:has(+ .y)', '.a + #b',
  ]) {
    expect(weakSiblingTargets(selector), selector).toEqual([])
  }
  expect(weakSiblingTargets('.x:has(+ p)')).toEqual(['p'])
  expect(weakSiblingTargets('.a:nth-child(n + 2 of .b)')).toEqual([])
  expect(weakSiblingTargets('.a:nth-child(n + 2 of .b ~ p)')).toEqual(['p'])
})

it('lets no package stylesheet lead a sibling combinator to a part without a class, attribute or id', () => {
  const failures = packageStylesheets().flatMap(file => selectorsOf(readFileSync(file, 'utf8'))
    .filter(({ selector }) => weakSiblingTargets(selector).length > 0)
    .map(({ line, selector }) => `${file.replace(/^.*\/packages\//, 'packages/')}:${String(line)}: ${selector.replace(/\s+/g, ' ')}`))
  expect(failures).toEqual([])
})
