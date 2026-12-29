import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { Channel, endpoint, listen, serve } from '../src/channel.ts'
import { readLines } from '../src/lines.ts'
import { launch } from '../src/launch.ts'

const text = '一\u2028二\u2029三\u0085四\r五'

test('only LF terminates a record, even across partial UTF-8 sequences and large reads', () => {
  const pipe = new PassThrough()
  const lines: string[] = []
  readLines(pipe, line => lines.push(line))
  const bytes = Buffer.from(text)
  for (const byte of bytes) pipe.write(Buffer.from([byte]))
  assert.deepEqual(lines, [])
  const long = '字'.repeat(180000)
  pipe.write(Buffer.from('\n\n' + long.slice(0, 1000)))
  pipe.end(Buffer.from(long.slice(1000) + '\n' + text + '\n半条'))
  assert.deepEqual(lines, [text, '', long, text])
})

test('the same byte limit applies to both kinds of private socket path', () => {
  for (const directory of ['guard', 'terminal'] as const) {
    const prefix = '/中文'
    const root = prefix + 'a'.repeat(103 - Buffer.byteLength(endpoint(prefix, directory)))
    assert.equal(Buffer.byteLength(endpoint(root, directory)), 103)
    assert.throws(() => endpoint(root + 'x', directory), /103/)
  }
})

test('guard request, reply and startup pipes preserve embedded Unicode separators', async (t) => {
  const root = mkdtempSync('/tmp/oa-lines-')
  mkdirSync(join(root, 'run', 'guard'), { recursive: true })
  const path = endpoint(root)
  const server = await listen(path, socket => serve(socket, async value => value))
  const channel = new Channel(path)
  t.after(() => {
    channel.close()
    server.close()
    rmSync(root, { recursive: true, force: true })
  })
  const payload = text + '长'.repeat(140000)
  assert.equal(await channel.request(payload), payload)
  const child = launch<string>(new URL('./lines-worker.ts', import.meta.url), text, { HOME: root, OA_DATA_ROOT: root }, root)
  assert.equal(await child.opened, text)
  await child.exited
})
