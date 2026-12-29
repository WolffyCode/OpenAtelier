import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { identity, type Identity } from '../src/process.ts'

export interface Trace extends Identity {
  event: string
  at: number
  parent: number
}

export function trace(root: string, event: string, target: Identity) {
  const row: Trace = { ...target, event, at: Date.now(), parent: process.ppid }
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
