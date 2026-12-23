/** The three report formats share locations and optional source details. */
import type { CommandRun } from '../../../contract.ts'
import { fieldsOf, lineOf, listOf, numberOf } from '../../model/fields.ts'
import type { CardState } from '../../view/parts/index.ts'

/** A single result in a group. */
export interface Entry {
  name: string
  state: CardState
  path?: string | undefined
  line?: number | undefined
  detail?: string | undefined
  source?: string | undefined
  time?: number | undefined
  rule?: string | undefined
  auto?: boolean | undefined
  library?: boolean
}

/** A turn's report. */
export interface Report {
  kind: 'tests' | 'checks' | 'stack'
  rows: Entry[]
  error?: string
  raw?: string
  counts?: { failed: number; passed: number; skipped: number }
  file?: string
}

const asText = (v: unknown) => typeof v === 'string' ? v.slice(0, 8000) : undefined
function json(text: string): unknown {
  try { return JSON.parse(text) } catch (_invalid) { return undefined }
}

function state(value: unknown): CardState | undefined {
  switch (value) {
    case 'success': case 'passed': case 'ok': case 'fixed': return 'passed'
    case 'failure': case 'error': case 'failed': return 'failed'
    case 'pending': case 'todo': case 'disabled': case 'skipped': return 'skipped'
    case 'running': return 'running'
    case 'waiting': return 'waiting'
    default: return undefined
  }
}

function junit(text: string): Entry[] {
  if (typeof DOMParser === 'undefined' || /<!DOCTYPE|<!ENTITY/iu.test(text)) return []
  const document = new DOMParser().parseFromString(text, 'application/xml')
  if (!['testsuite','testsuites'].includes(document.documentElement.tagName)) return []
  const entries = [...document.querySelectorAll('testcase')]
  if (entries.length > 2000) return []
  const rows = entries.flatMap((test): Entry[] => {
    const name = lineOf(test.getAttribute('name'))
    const path = lineOf(test.getAttribute('file') ?? test.closest('testsuite')?.getAttribute('file') ?? test.getAttribute('classname'))
    if (!name || !path) return []
    const failure = test.querySelector('failure,error')
    const time = test.getAttribute('time')
    let result: CardState = test.querySelector('skipped') ? 'skipped' : 'passed'
    if (failure) result = 'failed'
    return [{ name, path, state: result, time: time ? numberOf(Number(time) * 1000) : undefined,
      line: Number(test.getAttribute('line')) || undefined, source: asText(failure?.textContent || failure?.getAttribute('message')) }]
  })
  return rows.length === entries.length ? rows : []
}

function tests(text: string): Report | undefined {
  const data = fieldsOf(json(text))
  const rows = text.trimStart().startsWith('<') ? junit(text) : []
  if (Array.isArray(data.testResults) && data.testResults.length > 2000) return undefined
  for (const raw of listOf(data.testResults)) {
    const file = fieldsOf(raw)
    const path = lineOf(file.name ?? file.testFilePath)
    if (!path) return undefined
    const cases = file.assertionResults ?? file.testResults
    if (!Array.isArray(cases) || cases.length + rows.length > 2000) return undefined
    if (!cases.length && file.status === 'failed') return undefined
    for (const value of listOf(cases)) {
      const test = fieldsOf(value)
      const name = lineOf(test.fullName ?? test.title)
      const result = state(test.status)
      if (!result || !name) return undefined
      rows.push({ path, name, state: result, time: numberOf(test.duration), line: numberOf(fieldsOf(test.location).line),
        source: asText(listOf(test.failureMessages).join('\n')) })
    }
  }
  if (rows.length) {
    const failed = numberOf(data.numFailedTests)
    if (failed !== undefined && failed !== rows.filter(row => row.state === 'failed').length) return undefined
    return { kind: 'tests', rows }
  }
  const summary = /^(?:\s*Tests\s+|Tests:\s+)([^\n]+)/mu.exec(text)?.[1]
  const count = (label: string) => Number(new RegExp('(\\d+) ' + label,'u').exec(summary ?? '')?.[1] ?? 0)
  const failed = numberOf(data.numFailedTests) ?? count('failed')
  const passed = numberOf(data.numPassedTests) ?? count('passed')
  const skipped = numberOf(data.numPendingTests) ?? count('skipped')
  if (!failed && !passed && !skipped) return undefined
  return { kind: 'tests', rows, counts: { failed, passed, skipped } }
}

/** Parse review findings. @param raw - JSON report. @returns validated findings. */
export function review(raw: unknown): Report | undefined {
  const rows = listOf(fieldsOf(raw).findings ?? raw).flatMap((item): Entry[] => {
    const f = fieldsOf(item)
    const name = lineOf(f.title)
    if (!name) return []
    let result: CardState = 'warning'
    if (['high','error','critical'].includes(String(f.severity))) result = 'failed'
    if (f.status === 'fixed' || f.severity === 'ok') result = 'passed'
    return [{ name, path: lineOf(f.file), line: numberOf(f.line), state: result, rule: lineOf(f.rule),
      detail: lineOf(f.detail), source: asText(f.fix) }]
  })
  if (rows.length) return { kind: 'checks', rows }
  return undefined
}

function checks(text: string): Report | undefined {
  const data = json(text)
  const rows: Entry[] = []
  let recognized = false
  for (const file of listOf(data).map(fieldsOf)) {
    const path = lineOf(file.filePath)
    if (!path || !Array.isArray(file.messages)) continue
    recognized = true
    for (const issue of listOf(file.messages).map(fieldsOf)) {
      const name = lineOf(issue.message)
      if (name) rows.push({ name, path, state: issue.severity === 2 ? 'failed' : 'warning',
        line: numberOf(issue.line), rule: lineOf(issue.ruleId), auto: !!issue.fix })
    }
  }
  for (const run of listOf(fieldsOf(data).runs).map(fieldsOf)) {
    if (!Array.isArray(run.results)) continue
    recognized = true
    for (const issue of listOf(run.results).map(fieldsOf)) {
      const loc = fieldsOf(fieldsOf(listOf(issue.locations)[0]).physicalLocation)
      const name = lineOf(fieldsOf(issue.message).text)
      if (name) rows.push({ name, path: lineOf(fieldsOf(loc.artifactLocation).uri), line: numberOf(fieldsOf(loc.region).startLine),
        state: issue.level === 'error' ? 'failed' : 'warning', rule: lineOf(issue.ruleId) })
    }
  }
  let current: string | undefined
  for (const line of text.split('\n')) {
    const ts = /^(.+?)(?:\((\d+),\d+\):|:(\d+):\d+ -) error (TS\d+): (.+)$/u.exec(line)
    if (ts) rows.push({ name: ts[5] ?? line, state: 'failed', path: ts[1], line: Number(ts[2] ?? ts[3]), rule: ts[4] })
    if (/^(?:\/|[A-Z]:\\)/u.test(line)) current = line
    const lint = /^\s+(\d+):\d+\s+(error|warning)\s+(.+?)\s{2,}(\S+)\s*$/u.exec(line)
    if (lint && current) rows.push({ name: lint[3] ?? line, path: current, line: Number(lint[1]),
      state: lint[2] === 'error' ? 'failed' : 'warning', rule: lint[4] })
  }
  return rows.length || recognized ? { kind: 'checks', rows: rows.slice(0,2000) } : undefined
}

function stack(raw: string): Report | undefined {
  const rows: Entry[] = []
  let error: string | undefined
  for (const line of raw.split('\n')) {
    if (/^(?:Caused by:\s*)?[\w.]*?(?:Error|Exception)(?:\s*:|$)/u.test(line)) error = line
    const frame = /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+)(?::\d+)?\)?\s*$/u.exec(line)
    const python = /^\s*File "([^"]+)", line (\d+), in (.+)$/u.exec(line)
    const path = frame?.[2] ?? python?.[1]
    const name = frame?.[1] ?? python?.[3] ?? path
    if (!path || !name) continue
    const no = Number(frame?.[3] ?? python?.[2])
    const library = /node_modules|^node:|site-packages|^internal\//u.test(path)
    const last = rows.at(-1)
    if (last && last.line === no && last.path === path && last.name === name) {
      last.time = (last.time ?? 1) + 1
      continue
    }
    rows.push({ path, name, line: no, library, state: 'skipped' })
  }
  if (!error || !rows.length) return undefined
  const culprit = rows.find(row => !row.library) ?? rows[0]
  if (culprit) culprit.state = 'failed'
  return { kind: 'stack', rows, error, raw }
}

/** Read a known report. @param kind - reader. @param body - output. @returns usable data or nothing. */
export function report(kind: Report['kind'], body: string): Report | undefined {
  if (kind === 'tests') return tests(body)
  if (kind === 'checks') return checks(body)
  return stack(body)
}

/** Require a recognized producer for machine reports. @param kind - reader. @param run - command. @returns parsed or file-backed data. */
export function fromRun(kind: Report['kind'], run: CommandRun): Report | undefined {
  if (kind === 'stack') return stack(run.output)
  const names = kind === 'tests' ? ['test','vitest','jest'] : ['lint','eslint','tsc','typecheck','oxlint','sarif']
  const found = run.lines?.find(({ words }) => {
    const program = words[0] ?? ''
    if (names.includes(program.split('/').at(-1) ?? '')) return true
    return ['pnpm','npm','yarn','bun'].includes(program) && names.includes(words[1] === 'run' ? words[2] ?? '' : words[1] ?? '')
  })
  if (!found) return undefined
  const at = found.words.findIndex(word => /^(?:--outputFile|--output-file|-o)(?:=|$)/u.test(word))
  if (at >= 0) {
    const file = found.words[at]?.split('=')[1] ?? found.words[at+1]
    if (file && !file.startsWith('-')) return { kind, rows: [], file: found.directory && !file.startsWith('/') ? `${found.directory}/${file}` : file }
  }
  return report(kind, run.output)
}
