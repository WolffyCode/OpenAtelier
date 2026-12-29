import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForEmpty } from '../src/index.ts'

test('单次查空不能提前返回，发现新进程后重新计数', async () => {
  const scans = [true, false, true, true]
  assert.ok(await waitForEmpty(async () => scans.shift()!, 1000))
  assert.equal(scans.length, 0)
})
