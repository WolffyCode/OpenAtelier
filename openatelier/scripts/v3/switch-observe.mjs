/** Copied beside the guard entry points in disposable installations only. Never record request or response data. */
import { appendFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Channel } from './channel.js'
import { identity } from './index.js'

const root = process.cwd()
const self = identity(process.pid)
const entry = basename(process.argv[1])
function note(event) {
  const at = Number(process.hrtime.bigint()) / 1e6
  appendFileSync(join(root, 'events'), JSON.stringify({ ...self, event, at }) + '\n')
}

note(entry)
process.once('exit', () => note('exit'))
if (entry === 'daemon.js') {
  let claims = 0
  const send = Channel.prototype.request
  Channel.prototype.request = async function (message) {
    const name = message.type === 'claim' ? 'claim-' + ++claims : message.type
    await mark('before-' + name)
    const answer = await send.call(this, message)
    await mark('after-' + name)
    return answer
  }
}

async function mark(event) {
  note(event)
  const file = join(root, '..', event + '.hold')
  while (existsSync(file)) await delay(10)
}
