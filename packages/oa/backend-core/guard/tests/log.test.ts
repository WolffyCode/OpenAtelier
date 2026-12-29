import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { appendLog } from '../src/log.ts'

test('一直报的错只留最新的两份，每份不超过 5MB，只有本人能读', (t) => {
  const root = mkdtempSync('/tmp/guard-log-')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'logs')
  const block = 'x'.repeat(1024 * 1024)
  for (let i = 0; i < 14; i++) appendLog(root, 'sample', `${block} ${i}`)
  appendLog(root, 'sample', 'last')
  assert.deepEqual(readdirSync(directory).sort(), ['sample.log', 'sample.previous.log'])
  for (const name of readdirSync(directory)) {
    const { size, mode } = statSync(join(directory, name))
    assert.ok(size < 5 * 1024 * 1024)
    assert.equal(mode & 0o777, 0o600)
  }
  assert.match(readFileSync(join(directory, 'sample.log'), 'utf8'), /^\d{4}-\S+Z last\n$/m)
  assert.match(readFileSync(join(directory, 'sample.previous.log'), 'utf8'), / 11\n$/)
})
