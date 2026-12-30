/** A separate client process with a real authenticated terminal stream. */
import { once } from 'node:events'
import { browser } from '../../apps/web/tests/browser.ts'

const [{ url, id, pid }] = await once(process, 'message')
const session = await browser({ after: cleanup => process.once('exit', cleanup) })(url)
const stream = session.plugins.connect('oa:terminal.attach', { id })
await stream.opened
stream.send({ type: 'text', text: 'client\r' })
let text = ''
let connected = false
for await (const frame of stream) {
  if (frame.type === 'size') continue
  stream.send({ type: 'processed', sequence: frame.sequence })
  if (connected) continue
  text += frame.text
  if (text.includes('received:client:' + pid + ':')) {
    process.send('connected')
    connected = true
  }
}
