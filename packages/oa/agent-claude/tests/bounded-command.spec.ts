/** A question to a connection's command is over in time, and leaves no process, whatever the command does. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test, type TestContext, vi } from 'vitest'
import { askCommand } from '../src/bounded-command.ts'

/** Enough for the command to be there on a busy machine. */
const answerMs = 3_000
/** Longer than the processes get to end by themselves, and are looked for after that. */
const endMs = 12_000

/** @param context The test, which takes the command away again.
 * @param body What the command does. It notes the processes it starts.
 * @returns Its path, and which of its processes are there.
 */
function launcher({ onTestFinished }: TestContext, body: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-bounded-')))
  const path = join(root, 'launch')
  const pids = join(root, 'pids')
  writeFileSync(path, `#!/bin/sh\necho $$ >> '${pids}'\n${body.replaceAll('PIDS', pids)}\n`)
  chmodSync(path, 0o755)
  const started = () => (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : [])
  const running = () => started().filter((pid) => {
    try {
      return process.kill(pid, 0)
    } catch {
      // It has ended.
      return false
    }
  })
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  return { path, started, running }
}

const child = "/bin/sleep 60 &\necho $! >> 'PIDS'\nwait\nwait"
const shapes = {
  'is the process itself': 'exec /bin/sleep 60',
  'keeps a child and passes no signal on': child,
  'ignores the request to end, as its child does': `trap '' TERM\n${child}`,
}

for (const [name, body] of Object.entries(shapes)) {
  test.concurrent(`a command that ${name} ends with the time it has, or with the caller`, { timeout: 3 * endMs }, async (context) => {
    for (const isLeft of [false, true]) {
      const { path, started, running } = launcher(context, body)
      const leaving = new AbortController()
      const question = { environment: {}, answerMs: isLeft ? endMs : answerMs, signal: leaving.signal, input: 'question\n' }
      const asked = askCommand([path], question, text)
      const refused = assert.rejects(asked, isLeft ? /gone/u : /did not answer in time/u)
      if (isLeft) {
        await vi.waitFor(() => { assert.equal(started().length, body.includes('&') ? 2 : 1) }, { timeout: endMs })
        leaving.abort(new Error('gone'))
      }
      await refused
      await vi.waitFor(() => { assert.deepEqual(running(), []) }, { timeout: endMs, interval: 100 })
      assert.ok(started().length > 0)
    }
  })
}

test.concurrent('a command that answered and does not leave is ended too, and one that is not there is refused', { timeout: 2 * endMs }, async (context) => {
  const { path, running } = launcher(context, `echo answer\n${child}`)
  const first = async (output: AsyncIterable<Buffer>) => {
    for await (const part of output) return part.toString().trim()
    return ''
  }
  assert.equal(await askCommand([path], { environment: {}, input: 'question\n' }, first), 'answer')
  await vi.waitFor(() => { assert.deepEqual(running(), []) }, { timeout: endMs, interval: 100 })
  await assert.rejects(askCommand(['/none/launch'], { environment: {} }, text), /ENOENT/u)
})
