import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'vitest'
import { processStartedAt } from '../src/process-start.ts'

test('tells when a process started, and nothing about one that is gone', async () => {
  const before = Date.now()
  const child = spawn('/bin/sleep', ['600'], { stdio: 'ignore' })
  const ended = once(child, 'exit')
  const startedAt = await processStartedAt(child.pid!)
  child.kill()
  await ended
  assert.ok(startedAt !== undefined)
  // Cut to the second.
  assert.ok(startedAt > before - 1000 && startedAt <= Date.now(), `${String(startedAt)} is not between ${String(before)} and now`)
  assert.equal(await processStartedAt(child.pid!), undefined)
})
