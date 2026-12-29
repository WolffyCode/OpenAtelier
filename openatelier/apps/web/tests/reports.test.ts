import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { keepReports } from '../src/reports.ts'

test('an error repeated all day keeps the newest lines in two bounded files', (t) => {
  const root = mkdtempSync('/tmp/oa-reports-')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const report = keepReports(root)
  const directory = join(root, 'logs')
  const block = 'x'.repeat(1024 * 1024)
  for (let i = 0; i < 14; i++) report('OpenAtelier: %s', block, i)
  report('last')
  assert.deepEqual(readdirSync(directory).sort(), ['backend.log', 'backend.previous.log'])
  for (const name of readdirSync(directory)) {
    const { size, mode } = statSync(join(directory, name))
    assert.ok(size < 6 * 1024 * 1024)
    assert.equal(mode & 0o777, 0o600)
  }
  assert.match(readFileSync(join(directory, 'backend.log'), 'utf8'), /^\d{4}-\S+Z last\n$/m)
  assert.match(readFileSync(join(directory, 'backend.previous.log'), 'utf8'), / 11\n$/)
  chmodSync(join(directory, 'backend.log'), 0o400)
  assert.doesNotThrow(() => report('nowhere'))
})
