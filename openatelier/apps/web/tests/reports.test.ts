import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { keepReports } from '../src/reports.ts'

test('reports are formatted like console.error, and a file that cannot be written stops nothing', (t) => {
  const root = mkdtempSync('/tmp/oa-reports-')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const report = keepReports(root)
  report('OpenAtelier: %s', 'reason', 3)
  const file = join(root, 'logs', 'backend.log')
  assert.match(readFileSync(file, 'utf8'), /^\d{4}-\S+Z OpenAtelier: reason 3\n$/)
  chmodSync(file, 0o400)
  assert.doesNotThrow(() => report('nowhere'))
})
