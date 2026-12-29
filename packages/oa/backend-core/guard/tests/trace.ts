import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { identity, type Identity } from '../src/process.ts'

export interface Trace extends Identity {
  event: string
  at: number
  parent: number
}

// The wall clock can be adjusted during a handover. All processes share the kernel monotonic clock.
export function now() { return Number(process.hrtime.bigint()) / 1e6 }

export function trace(root: string, event: string, target: Identity) {
  const row: Trace = { ...target, event, at: now(), parent: process.ppid }
  appendFileSync(join(root, 'trace'), JSON.stringify(row) + '\n')
}

export function history(root: string): Trace[] {
  const path = join(root, 'trace')
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line))
}

export async function barrier(root: string, event: string) {
  const file = join(root, event + '.hold')
  if (!existsSync(file)) return
  trace(root, event, identity(process.pid))
  while (existsSync(file)) await delay(10)
}

/** A busy test runner may observe an exit late. Only the worker's own exit event determines the elapsed time. */
export function verifyExit(events: Trace[], target: Identity, since: number, waitMs: number) {
  const exit = events.find(row => row.event === 'exit' && row.pid === target.pid && row.started === target.started)
  assert.ok(exit, '未记录退出时刻')
  const elapsed = exit.at - since
  assert.ok(elapsed >= waitMs && elapsed <= waitMs + 5000, `实际退出间隔 ${elapsed} ms，等待期 ${waitMs} ms`)
}
