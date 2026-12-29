import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { identity, signal, type Context, type Identity } from '../src/index.ts'
import { trace } from './trace.ts'

let child: Identity
let stopped: string

export async function start({ root }: Context) {
  stopped = join(root, 'stopped')
  const sleep = spawn('/bin/sleep', ['40'], { stdio: 'ignore' })
  await once(sleep, 'spawn')
  child = identity(sleep.pid!)
  trace(root, 'partial', child)
  throw Object.assign(new Error('failed after spawn'), { code: 'oa:error.partial' })
}

export async function stop() {
  signal(child, 'SIGTERM')
  appendFileSync(stopped, 'stop\n')
}
