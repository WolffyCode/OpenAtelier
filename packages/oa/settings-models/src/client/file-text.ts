/** Reading the text of a settings file: what is wrong with it, on which line, and where a value stands. @module */
import { jsonLanguage } from '@codemirror/lang-json'
import { parse, TomlError } from 'smol-toml'
import { type Fields, isFields, type Path } from '../more.ts'

type SyntaxNode = ReturnType<typeof jsonLanguage.parser.parse>['topNode']

/** What can be wrong with the form of a file. */
export type FormFault =
  | 'empty' | 'notObject' | 'extra' | 'unclosed' | 'quote' | 'commaExtra' | 'commaMissing' | 'bracket' | 'colon' | 'nameQuote' | 'malformed'
  | 'pair' | 'tableBracket' | 'twice'

/** Something wrong on one line of a file. */
export interface FormProblem {
  readonly line: number
  readonly why: FormFault
}

/** A file that could be read, or what is wrong with it. */
export type Reading = { readonly value: Fields } | { readonly problem: FormProblem }

function lineAt(text: string, position: number): number {
  return text.slice(0, position).split('\n').length
}

/** Where the text stops being JSON, and why. A missing comma belongs to the line it is missing on, not to the next one. */
function jsonProblem(text: string): FormProblem {
  if (text.trim() === '') return { line: 1, why: 'empty' }
  let at = text.length
  jsonLanguage.parser.parse(text).iterate({ enter: (node) => {
    if (node.type.isError) at = Math.min(at, node.from)
  } })
  at += /^\s*/.exec(text.slice(at))?.[0].length ?? 0
  const before = text.slice(0, at).trimEnd()
  const next = text[at] ?? ''
  const here = lineAt(text, at)
  const previous = lineAt(text, before.length)
  const last = before.at(-1) ?? ''
  const isAfterValue = /["\]}\w]/.test(last)
  if (next === '') return { line: previous, why: 'unclosed' }
  if (/[}\]]$/.test(before) && isComplete(before)) return { line: here, why: 'extra' }
  // A text that is not closed runs to the end of its line.
  const line = text.slice(at).split('\n', 1)[0] ?? ''
  if (next === '"' && (line.match(/(?<!\\)"/g) ?? []).length % 2 === 1) return { line: here, why: 'quote' }
  if (/[}\]]/.test(next)) return last === ',' ? { line: previous, why: 'commaExtra' } : { line: here, why: 'bracket' }
  if (next === ',') return { line: here, why: 'commaExtra' }
  if (isAfterValue) {
    const isNamed = /(?:[{,]|^)\s*"(?:[^"\\\n]|\\.)*"$/.test(before) && last === '"' && !/:\s*"(?:[^"\\\n]|\\.)*"$/.test(before)
    if (isNamed && next !== '"') return { line: here, why: 'colon' }
    return { line: previous, why: 'commaMissing' }
  }
  if (last === '{' || last === ',') return { line: here, why: 'nameQuote' }
  return { line: here, why: 'malformed' }
}

function isComplete(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    // Not all of it, or none at all.
    return false
  }
}

/**
 * Read a file that is a JSON object.
 * @param text - the file.
 * @returns its fields, or what is wrong with it.
 */
export function readJson(text: string): Reading {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // Told by the place it is at.
    return { problem: jsonProblem(text) }
  }
  return isFields(value) ? { value } : { problem: { line: 1, why: 'notObject' } }
}

const PAIR = /^\s*(?:[\w-]+|"[^"]*"|'[^']*')(?:\s*\.\s*(?:[\w-]+|"[^"]*"|'[^']*'))*\s*=\s*\S/

function tomlFault(line: string): FormFault {
  const code = line.replace(/\s+#[^"']*$/, '')
  if (/^\s*\[/.test(code)) return 'tableBracket'
  if ((code.match(/(?<!\\)"/g) ?? []).length % 2 === 1) return 'quote'
  return PAIR.test(code) ? 'malformed' : 'pair'
}

/**
 * Read a file that is TOML.
 * @param text - the file.
 * @returns its fields, or what is wrong with it.
 */
export function readToml(text: string): Reading {
  try {
    return { value: parse(text) }
  } catch (error) {
    if (!(error instanceof TomlError)) throw error
    const lines = text.split('\n')
    // What is missing at the end of a line is found only at the start of the next one.
    const isTwice = /redefine|already|duplicate/i.test(error.message)
    const isNext = !isTwice && error.column <= 1 && error.line > 1
    const line = Math.min(isNext ? error.line - 1 : error.line, lines.length)
    return { problem: { line, why: isTwice ? 'twice' : tomlFault(lines[line - 1] ?? '') } }
  }
}

function childAt(node: SyntaxNode, step: string | number, text: string): SyntaxNode | null {
  if (typeof step === 'number') {
    const items = node.getChildren('⚠').length > 0 ? [] : valuesOf(node)
    return items[step] ?? null
  }
  return node.getChildren('Property').find((property) => {
    const name = property.getChild('PropertyName')
    return name !== null && text.slice(name.from, name.to) === JSON.stringify(step)
  }) ?? null
}

function valuesOf(node: SyntaxNode): SyntaxNode[] {
  const values: SyntaxNode[] = []
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (!/^[[\],]$/.test(child.name)) values.push(child)
  }
  return values
}

/**
 * Tell where a value of a JSON file stands.
 * @param text - the file, which can be read.
 * @param path - what leads to the value.
 * @returns its line; that of the nearest part around it when it is not there.
 */
export function lineInJson(text: string, path: Path): number {
  let node = jsonLanguage.parser.parse(text).topNode.firstChild
  let line = 1
  for (const step of path) {
    const child = node === null ? null : childAt(node, step, text)
    if (child === null) break
    line = lineAt(text, child.from)
    node = child.name === 'Property' ? child.lastChild : child
  }
  return line
}

const TABLE = /^\s*\[{1,2}\s*([^\]]+?)\s*\]{1,2}\s*(?:#.*)?$/
const NAME = /^\s*((?:[\w-]+|"[^"]*"|'[^']*')(?:\s*\.\s*(?:[\w-]+|"[^"]*"|'[^']*'))*)\s*=/

function stepsIn(name: string): string[] {
  return (name.match(/"[^"]*"|'[^']*'|[\w-]+/g) ?? []).map(step => step.replaceAll(/^["']|["']$/g, ''))
}

/**
 * Tell where a value of a TOML file stands.
 * @param text - the file, which can be read.
 * @param path - what leads to the value.
 * @returns its line; that of the nearest part around it when it is written inline.
 */
export function lineInToml(text: string, path: Path): number {
  const wanted = path.filter(step => typeof step === 'string')
  let table: string[] = []
  let best = { line: 1, depth: 0 }
  text.split('\n').forEach((line, index) => {
    const header = TABLE.exec(line)?.[1]
    const name = NAME.exec(line)?.[1]
    if (header !== undefined) table = stepsIn(header)
    if (header === undefined && name === undefined) return
    const steps = header === undefined ? [...table, ...stepsIn(name ?? '')] : table
    const isOnTheWay = steps.every((step, depth) => step === wanted[depth])
    if (isOnTheWay && steps.length > best.depth) best = { line: index + 1, depth: steps.length }
  })
  return best.line
}
