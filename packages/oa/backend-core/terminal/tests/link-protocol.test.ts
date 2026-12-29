import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from 'node:net'
import { readLines } from '@openatelier/backend-core-guard'
import test from 'node:test'
import { readEndpoints } from '../src/host/records.ts'
import { terminalProtocol, type TerminalCommand, type TerminalDown, type TerminalReply } from '../src/protocol.ts'
import { linkFixture, until } from './link-fixture.ts'
import { palette } from './screen-helpers.ts'

test('hello precedes traffic, hidden IDs stay routable and successful input sends no response', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['raw'])
  await link.create(app.options('raw'))
  link.dispose()
  const [endpoint] = await readEndpoints(app.root)
  assert.ok(endpoint)
  const socket = connect(endpoint.path)
  t.after(() => { socket.destroy() })
  const frames: TerminalReply[] = []
  readLines(socket, line => frames.push(JSON.parse(line)))
  function send(seq: number, command: TerminalCommand) {
    socket.write(JSON.stringify({ seq, command }) + '\n')
  }
  const result = (seq: number) => until(() => frames.find(reply => reply.type === 'result' && reply.seq === seq))
  send(1, { type: 'hello', token: endpoint.token, protocol: terminalProtocol, tabs: null, palette })
  await result(1)
  assert.equal(frames[0]?.type, 'roster')
  send(2, { type: 'tabs', tabs: [] })
  await result(2)
  assert.deepEqual(frames.findLast(reply => reply.type === 'roster'), { type: 'roster', items: [], hidden: ['raw'] })
  send(9, { type: 'attach', id: 'raw' })
  await result(9)
  const screen = frames.find(reply => reply.type === 'frame')
  assert.ok(screen && screen.message.type === 'screen')
  assert.equal(screen.stream, 9)
  send(10, { type: 'input', stream: 9, message: { type: 'processed', sequence: screen.message.sequence } })
  send(11, { type: 'input', stream: 9, message: { type: 'bytes', bytes: '汉' } })
  send(12, { type: 'detach', stream: 9 })
  await result(12)
  assert.ok(!frames.some(reply => 'seq' in reply && reply.seq === 10))
  assert.ok(frames.some(reply => reply.type === 'error' && reply.seq === 11))
  assert.deepEqual(frames.find(reply => reply.type === 'end'), { type: 'end', stream: 9 })
})

test('new terminals get the requested history and notice, existing ones receive live palette changes', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['color'])
  await link.create({ ...app.options('color'), history: 2, notice: 'first-line-notice' })
  await app.shell('color')
  const frames: TerminalDown[] = []
  const view = await link.attach('color', frame => frames.push(frame))
  const initial = frames[0]
  assert.ok(initial?.type === 'screen')
  assert.match(initial.text, /first-line-notice/)
  await view.input({ type: 'processed', sequence: initial.sequence })
  await link.setPalette({ ...palette, background: '#123456' })
  const query = 'stty raw -echo; /usr/bin/perl -e \'print STDERR "\\e]11;?\\a"; sysread STDIN,$x,128; print unpack("H*",$x)\' > result; stty sane'
  await view.input({ type: 'text', text: query + '\r' })
  await until(() => app.result('color'))
  assert.equal(app.result('color'), Buffer.from('\x1b]11;rgb:1212/3434/5656\x1b\\').toString('hex'))
  await view.input({ type: 'text', text: 'for i in {1..60}; do print -r -- "line-$i@"; done\r' })
  await until(() => frames.some(frame => frame.type === 'output' && frame.text.includes('line-60@')))
  view.close()
  const recent: TerminalDown[] = []
  await link.attach('color', frame => recent.push(frame))
  const restored = recent[0]
  assert.ok(restored?.type === 'screen')
  assert.doesNotMatch(restored.text, /line-1@/)
  assert.match(restored.text, /line-60@/)
})

test('a shell that fails during startup ends the live stream with the same reason as the next screen', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['early'])
  const viewOptions = app.options('early')
  writeFileSync(join(app.root, '.zshrc'), 'while [[ ! -f go ]]; do sleep 0.05; done\nprint -u2 "第 3 行：找不到 foo.zsh"\nexit 1\n')
  await link.create(viewOptions)
  const frames: TerminalDown[] = []
  const view = await link.attach('early', frame => frames.push(frame))
  writeFileSync(join(viewOptions.cwd, 'go'), '')
  const error = await view.done
  assert.match(String(error), /退出码 1/)
  const final = frames.findLast(frame => frame.type === 'screen')
  assert.ok(final && error)
  assert.match(final.text, /第 3 行：找不到 foo\.zsh[\s\S]*退出码 1/)
  assert.ok(final.text.includes(error.message))
  const restored: TerminalDown[] = []
  await link.attach('early', frame => restored.push(frame))
  assert.deepEqual(restored[0], final)
})

test('discovery skips a live record for a different protocol without contacting its socket', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['current'])
  const info = await link.create(app.options('current'))
  link.dispose()
  const [active] = await readEndpoints(app.root)
  assert.ok(active)
  const base = join(app.root, 'run', 'terminal', 'ffffffff')
  assert.notEqual(active.path, base + '.sock')
  writeFileSync(base + '.json', JSON.stringify({
    ...active, protocol: terminalProtocol + 1, version: 'other', path: base + '.sock', shells: [],
  }), { flag: 'wx', mode: 0o600 })
  assert.equal((await readEndpoints(app.root)).length, 2)
  const next = await app.open('one', null)
  assert.deepEqual(next.getSnapshot(), [info])
  assert.deepEqual(app.errors, [])
})
