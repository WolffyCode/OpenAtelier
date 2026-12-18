/**
 * Whether the recorded Markdown DOM corpus (`fixtures/markdown-dom`, written by markdown-dom-parity.client.spec.tsx)
 * differs from the corpus at a commit only by classes added to elements. The corpus is a compatibility baseline that is
 * not re-recorded for refactors; a change that only adds classes the stylesheet needs (0313 弱兄弟选择器: the sibling
 * rules lead to a paragraph and a list class) is checked with this before the re-recording is committed. Every element,
 * text, attribute, order and file must stay as it was; an element may only gain class names.
 *
 * Usage: npx tsx packages/client/ui-primitives/tests/markdown-corpus-class-diff.ts <commit>
 * @module
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const CORPUS = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/markdown-dom')
/** A serialized element: its indent, its tag and its attributes, each `name="JSON string"`, sorted by name. */
const ELEMENT_LINE = /^(\s*)<([\w-]+)((?: [\w:-]+="(?:[^"\\]|\\.)*")*)>$/u
const ATTRIBUTE = /([\w:-]+)=("(?:[^"\\]|\\.)*")/gu

interface ElementLine {
  readonly indent: string
  readonly tag: string
  readonly attributes: ReadonlyMap<string, string>
}

function elementOf(line: string): ElementLine | undefined {
  const match = ELEMENT_LINE.exec(line)
  if (match === null) return undefined
  const attributes = new Map<string, string>()
  for (const [, name = '', value = '""'] of (match[3] ?? '').matchAll(ATTRIBUTE)) attributes.set(name, JSON.parse(value) as string)
  return { indent: match[1] ?? '', tag: match[2] ?? '', attributes }
}

const classesOf = (element: ElementLine): string[] => (element.attributes.get('class') ?? '').split(/\s+/u).filter(name => name !== '')

/**
 * What one element line has changed beyond classes added to it.
 * @param before - the line in the corpus at the commit.
 * @param after - the line now.
 * @returns why the change is not only added classes; undefined when it is.
 */
function lineProblem(before: string, after: string): string | undefined {
  const was = elementOf(before)
  const is = elementOf(after)
  if (was === undefined || is === undefined) return 'text or structure changed'
  if (was.indent !== is.indent || was.tag !== is.tag) return 'element changed'
  const names = new Set([...was.attributes.keys(), ...is.attributes.keys()])
  for (const name of names) {
    if (name !== 'class' && was.attributes.get(name) !== is.attributes.get(name)) return `attribute ${name} changed`
  }
  const added = new Set(classesOf(is))
  const lost = classesOf(was).filter(name => !added.has(name))
  return lost.length === 0 ? undefined : `classes lost: ${lost.join(' ')}`
}

/**
 * The changes between two recordings of one corpus file that are more than classes added to elements.
 * @param before - the file at the commit.
 * @param after - the file now.
 * @returns each change, by line; empty when only classes were added.
 */
function classOnlyProblems(before: string, after: string): string[] {
  const wasLines = before.split('\n')
  const isLines = after.split('\n')
  if (wasLines.length !== isLines.length) return [`${String(wasLines.length)} lines became ${String(isLines.length)}`]
  const problems: string[] = []
  for (const [index, line] of isLines.entries()) {
    const was = wasLines[index] ?? ''
    if (line === was) continue
    const problem = lineProblem(was, line)
    if (problem !== undefined) problems.push(`line ${String(index + 1)}: ${problem}\n  - ${was}\n  + ${line}`)
  }
  return problems
}

function corpusAt(commit: string): Map<string, string> {
  const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: CORPUS, encoding: 'utf8' }).trim()
  const path = relative(repository, CORPUS)
  const names = execFileSync('git', ['ls-tree', '--name-only', `${commit}:${path}`], { cwd: repository, encoding: 'utf8' }).split('\n').filter(Boolean)
  return new Map(names.map(name => [name, execFileSync('git', ['show', `${commit}:${path}/${name}`], { cwd: repository, encoding: 'utf8' })]))
}

const commit = process.argv[2]
if (commit === undefined) throw new Error('Usage: markdown-corpus-class-diff.ts <commit>')
const before = corpusAt(commit)
const now = readdirSync(CORPUS).filter(name => name.endsWith('.txt'))
const report: string[] = []
for (const name of new Set([...before.keys(), ...now])) {
  const was = before.get(name)
  if (was === undefined || !now.includes(name)) {
    report.push(`${name}: ${was === undefined ? 'new' : 'gone'}`)
    continue
  }
  for (const problem of classOnlyProblems(was, readFileSync(join(CORPUS, name), 'utf8'))) report.push(`${name}: ${problem}`)
}
const changed = now.filter(name => before.get(name) !== readFileSync(join(CORPUS, name), 'utf8')).length
console.log(`${String(now.length)} files, ${String(changed)} changed, ${String(report.length)} changes beyond added classes`)
for (const line of report) console.log(line)
process.exitCode = report.length === 0 ? 0 : 1
