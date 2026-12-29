import { existsSync } from 'node:fs'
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
const request = Channel.prototype.request
Channel.prototype.request = async function<T>(message: { type: string }): Promise<T> {
  const event = message.type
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
