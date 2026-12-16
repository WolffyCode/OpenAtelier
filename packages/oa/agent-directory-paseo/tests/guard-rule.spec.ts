/**
 * The rule that keeps a check and what it guards in one synchronous run: outside the guard itself, no source reaches
 * a connection's client except through `guard.use` or `guard.run`, whose callbacks run right after the check, and
 * an awaited value is only used through `take`, which checks again as it is used. The type of `run` enforces `take`;
 * this test keeps the client from being reached around the guard.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

const sources = fileURLToPath(new URL('../src', import.meta.url))
/** The guard is the one place that holds the client. */
const guardFile = 'leases.ts'
const forbidden: [RegExp, string][] = [
  [/\.client\b/, 'reads a lease client directly'],
  [/\{[^}]*\bclient\b[^}]*\}\s*=/, 'destructures a client'],
  [/\.after\(/, 'checks in an async helper, which resumes its caller a microtask later'],
]

test('no source reaches the daemon client around the guard', () => {
  const files = readdirSync(sources).filter(file => file.endsWith('.ts') && file !== guardFile)
  assert.ok(files.length > 5)
  const findings: string[] = []
  for (const file of files) {
    const lines = readFileSync(join(sources, file), 'utf8').split('\n')
    for (const [index, line] of lines.entries()) {
      for (const [pattern, reason] of forbidden) {
        if (pattern.test(line)) findings.push(`${file}:${String(index + 1)} ${reason}`)
      }
    }
  }
  assert.deepEqual(findings, [])
})

test('the rule itself finds each way around the guard', () => {
  const samples = ['const x = lease.client.fetchAgent(id)', 'const { client } = guard.lease', 'await guard.after(p)']
  for (const [index, [pattern]] of forbidden.entries()) {
    assert.ok(pattern.test(samples[index]!), samples[index])
  }
})
