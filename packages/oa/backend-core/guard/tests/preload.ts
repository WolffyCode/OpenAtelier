import { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Channel } from '../src/channel.ts'
import { identity } from '../src/process.ts'
import { recordChildren } from './birth.ts'
import { barrier, trace } from './trace.ts'

// This runs before loading the guard, wrapper or worker module, including failed launches.
const root = process.env.OA_DATA_ROOT!
recordChildren(root)
const self = identity(process.pid)
trace(root, basename(process.argv[1]!), self)
if (basename(process.argv[1]!) === 'worker.ts') process.once('exit', () => trace(root, 'exit', self))

// Moves the shared clock of the processes under test forward, in milliseconds.
const clock = process.hrtime.bigint
process.hrtime.bigint = () => {
  const file = join(root, 'clock')
  return clock() + (existsSync(file) ? BigInt(readFileSync(file, 'utf8')) * 1_000_000n : 0n)
}

let settled = 0
const request = Channel.prototype.request
Channel.prototype.request = async function<T>(message: { type: string }): Promise<T> {
  const event = message.type
  if (event === 'replace' && existsSync(join(root, 'disconnect-replace'))) this.close()
  if (event === 'settled') await barrier(root, `settle-${++settled}`)
  if (event === 'handover' && existsSync(join(root, 'drop-handover'))) {
    trace(root, 'dropped-handover', self)
    return undefined as T
  }
  await barrier(root, `before-${process.pid}-${event}`)
  await barrier(root, `before-${event}`)
  const reply = await request.call(this, message)
  trace(root, `after-${event}`, self)
  await barrier(root, `after-${event}`)
  return reply as T
}

// Only the asynchronous exit probe for this fixture's selected identity fails.
const prototype = ChildProcess.prototype as ChildProcess & { spawn(options: { file: string; args: string[] }): number }
const spawnProcess = prototype.spawn
prototype.spawn = function (options) {
  if (options.file === '/bin/ps' && options.args[1] === '-p' && existsSync(join(root, `fail-ps-${options.args[2]}`))) {
    throw Object.assign(new Error('ps'), { code: 'EAGAIN' })
  }
  return spawnProcess.call(this, options)
}
