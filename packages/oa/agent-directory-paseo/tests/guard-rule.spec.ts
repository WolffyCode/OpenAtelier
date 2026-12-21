/**
 * The rules that keep a check and what it guards in one synchronous run, on both sides of a request.
 *
 * Going in: outside the guard itself, no source reaches a connection's client except through `guard.use`, `guard.run`
 * or, for a write, the account's permit, whose callbacks run right after the check; an awaited value is only used
 * through `take`, which checks again as it is used. The type of `run` enforces `take`.
 *
 * Going out: public frames leave only through an outlet, built by an offer in the run that hands them out, and a
 * request's outcome (create, send, refresh, answer, stop) only through the gate of `withLease`. The account is
 * concluded only by `login`, `confirm` and `permit`, which interpret a read in the run that finds it current, and
 * shown only with a `Moment`, which only a live guard gives out. The types enforce the offers and the moment;
 * this test keeps the code from going around them.
 *
 * What a line scan cannot see is left to tests/microtask.spec.ts, which moves a loss, a cancellation or a newer
 * account read to every microtask after an answer: a client or a moment handed to a helper that keeps it under another
 * name, a value awaited without `take` (such as the first page of an agent subscription), and anything awaited
 * inside a helper the guard's callback calls.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

const sources = fileURLToPath(new URL('../src', import.meta.url))
/** The guard is the one place that holds the client. */
const guardFile = 'leases.ts'
/** The account is the one place that writes a turn, through its permit, and reads its own cache. */
const accountFile = 'account.ts'
/** Answers, stops, the mark of a stopped turn, settings and what is done to a task are writes too, made where they are decided. None
 * of them starts a turn of its own.
 */
const decidingFiles = ['interactions.ts', 'options.ts', 'tasks.ts', 'timeline.ts']

interface Rule {
  readonly pattern: RegExp
  readonly reason: string
  /** A line the rule must find. */
  readonly sample: string
  /** Files where the line is the rule's own implementation. */
  readonly owners: readonly string[]
}

const rules: readonly Rule[] = [
  { pattern: /\.client\b/, reason: 'reads a lease client directly', sample: 'const x = lease.client.fetchAgent(id)', owners: [guardFile] },
  { pattern: /\{[^}]*\bclient\b[^}]*\}\s*=/, reason: 'destructures a client', sample: 'const { client } = guard.lease', owners: [guardFile] },
  { pattern: /\.after\(/, reason: 'checks in an async helper, which resumes its caller a microtask later', sample: 'await guard.after(p)', owners: [] },
  {
    pattern: /\b(use|run|write|permit)\(\s*(guard,\s*)?\(?\s*(\w+)\s*\)?\s*=>\s*\3\s*\)/,
    reason: 'hands the client out of its callback', sample: 'const saved = guard.use(client => client)', owners: [],
  },
  { pattern: /\b\w+\s*=\s*client\b(?![.\w])/, reason: 'keeps the client in a variable', sample: 'held = client', owners: [] },
  {
    pattern: /\b(use|run|write|permit|interpret)\(\s*(guard,\s*)?async\b/,
    reason: 'awaits inside a guarded call, after its check', sample: 'guard.run(async client => { await x; return client.y() })', owners: [],
  },
  { pattern: /\bguard\.write\(/, reason: 'writes around the account permit', sample: 'const sent = guard.write(call)', owners: [accountFile, ...decidingFiles] },
  { pattern: /\baccount\.known\(/, reason: 'reads the account cache without a moment', sample: 'const login = this.account.known(generation)', owners: [] },
  { pattern: /\bthis\.known\(/, reason: 'reads the account cache without a moment', sample: 'return this.known(moment.generation)', owners: [accountFile] },
  { pattern: /\basync\s*\(?\s*moment\b/, reason: 'awaits while it holds a moment', sample: 'offer(async moment => frame)', owners: [] },
  { pattern: /\b(let|var)\s+\w*[mM]oment\b|\bthis\.\w*[mM]oment\s*=/, reason: 'keeps a moment', sample: 'let moment = Moment.of(guard)', owners: [] },
  {
    pattern: /AsyncGenerator<(ReportFrame|NativeFrame|ConversationFrame)>/,
    reason: 'yields public frames, which an async generator hands out a microtask after its check',
    sample: 'async *follow(signal: AbortSignal): AsyncGenerator<NativeFrame> {', owners: [],
  },
]

/** Each public stream goes out through an outlet. */
const outlets: readonly [string, RegExp][] = [
  ['catalog.ts', /follow\(query: CatalogQuery, signal: AbortSignal\): AsyncIterableIterator<ReportFrame> \{\n\s*return outlet\(this\.frames\(query, signal\)\)/],
  ['sessions.ts', /follow\(signal: AbortSignal\): AsyncIterableIterator<NativeFrame> \{\n\s*return outlet\(this\.frames\(signal\)\)/],
  ['tasks.ts', /follow\(native: NativeRef, taskId: TaskId, signal: AbortSignal\): AsyncIterableIterator<ConversationFrame> \{\n\s*return outlet\(this\.frames\(native, taskId, signal\)\)/],
  ['timeline.ts', /follow\(native: NativeRef, _from: Cursor \| undefined, signal: AbortSignal\): AsyncIterableIterator<ConversationFrame> \{\n\s*return outlet\(this\.frames\(native, signal\)\)/],
]

test('no source reaches the daemon client, writes, or reads the account around the guard', () => {
  const files = readdirSync(sources).filter(file => file.endsWith('.ts'))
  assert.ok(files.length > 5)
  const findings: string[] = []
  for (const file of files) {
    const lines = readFileSync(join(sources, file), 'utf8').split('\n')
    for (const [index, line] of lines.entries()) {
      for (const { pattern, reason, owners } of rules) {
        if (!owners.includes(file) && pattern.test(line)) findings.push(`${file}:${String(index + 1)} ${reason}`)
      }
    }
  }
  assert.deepEqual(findings, [])
})

test('every public stream hands its frames out through an outlet', () => {
  for (const [file, pattern] of outlets) {
    assert.match(readFileSync(join(sources, file), 'utf8'), pattern, file)
  }
})

test('the rules themselves find each way around the guard', () => {
  for (const { pattern, sample } of rules) {
    assert.ok(pattern.test(sample), sample)
  }
})
