import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyExit } from './trace.ts'

test('晚检查不误报；提前和超时退出、同号不同身份都拦住', () => {
  const target = { pid: 42, started: 'original' }
  const event = { ...target, parent: 1, event: 'exit', at: 61_000 }
  verifyExit([event], target, 1000, 60_000)
  assert.throws(() => verifyExit([{ ...event, at: 60_999 }], target, 1000, 60_000))
  assert.throws(() => verifyExit([{ ...event, at: 66_001 }], target, 1000, 60_000))
  assert.throws(() => verifyExit([{ ...event, started: 'new' }], target, 1000, 60_000))
})
