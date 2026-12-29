import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, readProcesses, signal, waitForEmpty } from '@openatelier/backend-core-guard'
import { readEndpoints } from '../src/host/records.ts'
import type { TerminalDown } from '@openatelier/contracts-backend'
import { terminalProtocol } from '../src/protocol.ts'
import { palette } from './screen-helpers.ts'
import { linkFixture, until } from './link-fixture.ts'

test('the private socket refuses other tokens, other protocols and commands before authentication', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['private'])
  assert.deepEqual(link.getSnapshot(), [])
  const info = await link.create(app.options('private'))
  const [endpoint] = await readEndpoints(app.root)
  assert.ok(endpoint)
  const record = endpoint.path.replace(/\.sock$/, '.json')
  assert.equal(statSync(record).mode & 0o777, 0o600)
  assert.equal(JSON.parse(readFileSync(record, 'utf8')).protocol, terminalProtocol)
  for (const command of [
    { type: 'hello', token: 'wrong', protocol: terminalProtocol, tabs: [], palette },
    { type: 'hello', token: endpoint.token, protocol: terminalProtocol + 1, tabs: [], palette },
    { type: 'rename', id: info.id, title: 'stolen' },
  ]) {
    const socket = connect(endpoint.path)
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(3000) })
    t.after(() => { socket.destroy() })
    let received = ''
    socket.on('data', (chunk) => { received += chunk })
    socket.write(JSON.stringify({ seq: 1, command }) + '\n')
    await closed
    const reply = JSON.parse(received)
    assert.equal(reply.type, 'error')
    assert.equal(reply.seq, 1)
    assert.ok(!received.includes(endpoint.token))
    assert.deepEqual(link.getSnapshot(), [info])
  }
})

test('two generations merge rosters, route by ID, and retire only the empty old host', async (t) => {
  const app = await linkFixture(t)
  const old = await app.open('one', ['old'])
  const oldInfo = await old.create(app.options('old'))
  const original = await app.shell('old')
  old.dispose()
  const link = await app.open('two', ['old', 'new'])
  const changes: string[][] = []
  const unsubscribe = link.subscribe(() => changes.push(link.getSnapshot().map(item => item.id)))
  await app.save(['new'])
  assert.deepEqual(link.getSnapshot(), [])
  assert.deepEqual(await link.create(app.options('old')), oldInfo)
  await app.save(['old', 'new'])
  await until(() => link.getSnapshot().some(item => item.id === 'old'))
  assert.deepEqual(link.getSnapshot(), [oldInfo])
  const next = await link.create(app.options('new'))
  const neighbor = await app.shell('new')
  assert.equal((await readEndpoints(app.root)).length, 2)
  assert.deepEqual(new Set(link.getSnapshot().map(item => item.id)), new Set(['old', 'new']))
  assert.deepEqual(link.interrupted(terminalProtocol), [])
  assert.deepEqual(link.interrupted(terminalProtocol + 1), link.getSnapshot())
  assert.deepEqual(link.interrupted(), link.getSnapshot())
  await link.rename('old', 'changed')
  assert.equal(link.getSnapshot().find(item => item.id === 'old')?.title, 'changed')
  const frames: TerminalDown[] = []
  const view = await link.attach('old', frame => frames.push(frame))
  assert.equal(frames[0]?.type, 'screen')
  assert.equal(frames[1]?.type, 'size')
  await view.input({ type: 'text', text: 'print -r -- "old:$$" > result\r' })
  await until(() => app.result('old') === `old:${original.pid}`)
  await view.input({ type: 'text', text: 'exit\r' })
  assert.equal(await view.done, undefined)
  await app.save(['new'])
  await app.empty(original)
  await until(async () => (await readEndpoints(app.root)).length === 1)
  assert.ok(alive(neighbor))
  assert.deepEqual(link.getSnapshot(), [next])
  assert.ok(changes.some(ids => ids.length === 2))
  assert.deepEqual(changes.at(-1), ['new'])
  unsubscribe()
})

test('losing the backend preserves the original zsh, the screen, and the host-side undo deadline', async (t) => {
  const app = await linkFixture(t)
  const backend = await app.backend()
  const kept = await app.shell('kept')
  const removed = await app.shell('removed')
  assert.ok(signal(backend, 'SIGKILL'))
  assert.ok(await waitForEmpty(async () => !alive(backend), 5000))
  await app.empty(removed, 10_000)
  const replacement = await app.backend()
  assert.notDeepEqual(replacement, backend)
  await until(() => app.result('kept') === `after:${kept.pid}`)
  assert.ok(alive(kept))
})

test('a failed viewer ends alone and an exited shell is reported before its tab is removed', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['exit'])
  await link.create(app.options('exit'))
  const shell = await app.shell('exit')
  const other = await link.attach('exit', () => {})
  await other.input({ type: 'bytes', bytes: '字' })
  await until(() => app.errors.length)
  assert.match(String(app.errors.shift()), /无效的终端字节/)
  const bad = await link.attach('exit', () => { throw new Error('viewer gone') })
  assert.match(String(await bad.done), /viewer gone/)
  assert.match(String(app.errors[0]), /viewer gone/)
  const rejected = await link.attach('exit', async () => { throw new Error('send failed') })
  assert.match(String(await rejected.done), /send failed/)
  assert.match(String(app.errors[1]), /send failed/)
  await other.input({ type: 'text', text: 'exit 0\r' })
  await until(() => link.getSnapshot()[0]?.state === 'ended')
  assert.equal(link.getSnapshot()[0]?.exitCode, 0)
  assert.equal(await other.done, undefined)
  await app.empty(shell)
  await app.save([])
  assert.deepEqual(link.getSnapshot(), [])
})

test('shutdown does not wait for undo and failed launches keep their reason on screen', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['running', 'failed'])
  const failed = await link.create({ ...app.options('failed'), cwd: app.root + '/missing' })
  assert.equal(failed.state, 'failed')
  const frames: TerminalDown[] = []
  await link.attach('failed', frame => frames.push(frame))
  const screen = frames[0]
  assert.ok(screen?.type === 'screen')
  assert.match(screen.text, /missing.*不在了/)
  await link.create(app.options('running'))
  const shell = await app.shell('running')
  await app.save([])
  assert.deepEqual(link.getSnapshot(), [])
  const start = performance.now()
  await app.quit()
  await app.empty(shell)
  assert.ok(performance.now() - start < 8000)
})

test('a clean backend disconnect and a tab-less period before the first save do not close a shell', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', [])
  const options = app.options('original')
  const [first, second] = await Promise.all([link.create(options), link.create(options)])
  assert.deepEqual(first, second)
  const shell = await app.shell('original')
  await app.save([])
  assert.deepEqual(link.getSnapshot(), [first])
  await app.save(['original'])
  const copy = await link.create({ ...options, id: 'copy' })
  assert.equal(copy.cwd, first.cwd)
  assert.equal(copy.id, 'copy')
  await app.save(['original', 'copy'])
  link.dispose()
  const copiedShell = await app.shell('original', 2)
  assert.notEqual(copiedShell.pid, shell.pid)
  const reconnected = await app.open('one', ['copy'])
  assert.ok(alive(shell))
  assert.deepEqual(reconnected.getSnapshot(), [copy])
  await app.save(['copy', 'original'])
  assert.deepEqual(await reconnected.create(options), first)
  await app.save([])
  await app.save(null)
  await delay(8200)
  assert.ok(alive(shell))
  assert.ok(alive(copiedShell))
  assert.equal(reconnected.getSnapshot().length, 2)
})

test('a lost transport reconnects with a new screen and cannot replay keys from the old stream', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['live'])
  await link.create(app.options('live'))
  const shell = await app.shell('live')
  const worker = await app.control.get('terminal:one')
  assert.ok(worker)
  const view = await link.attach('live', () => {})
  const roster = link.getSnapshot()
  await assert.rejects(link.rename('live', 'disconnect-before-reply'), /终端连接已断开/)
  assert.ok(alive(worker))
  assert.match(String(await view.done), /终端连接已断开/)
  await assert.rejects(view.input({ type: 'text', text: 'echo wrong > result\r' }))
  await until(() => link.getSnapshot() !== roster)
  const frames: TerminalDown[] = []
  const next = await link.attach('live', frame => frames.push(frame))
  assert.equal(frames[0]?.type, 'screen')
  await next.input({ type: 'text', text: 'print -r -- $$ >> result\r' })
  await until(() => app.result('live'))
  assert.equal(app.result('live'), String(shell.pid))
  assert.ok(alive(shell))
})

test('loss of one host removes only its IDs and the current host is restarted by the guard', async (t) => {
  const app = await linkFixture(t)
  const old = await app.open('one', ['legacy'])
  await old.create(app.options('legacy'))
  const legacy = await app.shell('legacy')
  old.dispose()
  const link = await app.open('two', ['legacy', 'current'])
  await link.create(app.options('current'))
  const current = await app.shell('current')
  const one = await app.control.get('terminal:one')
  const two = await app.control.get('terminal:two')
  assert.ok(one && two)
  assert.ok(signal(one, 'SIGKILL'))
  await until(() => link.getSnapshot().length === 1)
  assert.equal(link.getSnapshot()[0]?.id, 'current')
  assert.ok(alive(current))
  assert.ok(signal(two, 'SIGKILL'))
  await until(() => link.getSnapshot().length === 0)
  await until(async () => {
    const replacement = await app.control.get('terminal:two')
    return replacement && replacement.pid !== two.pid
  })
  await app.empty(current)
  await app.empty(legacy)
})

test('guard observation lets the replacement collect a job born after the last shell registration', async (t) => {
  const app = await linkFixture(t)
  const link = await app.open('one', ['late'])
  await link.create(app.options('late'))
  const shell = await app.shell('late')
  const worker = await app.control.get('terminal:one')
  assert.ok(worker)
  const view = await link.attach('late', () => {})
  await view.input({ type: 'text', text: 'nohup /bin/sleep 30 </dev/null >/dev/null 2>&1 & echo $! > result\r' })
  const child = await until(async () => {
    const pid = Number(app.result('late'))
    if (!pid) return
    const row = (await readProcesses(pid)).get(pid)
    if (row?.parent === shell.pid && row.program === 'sleep') return row
  })
  try {
    assert.ok(signal(worker, 'SIGKILL'))
    await until(() => link.getSnapshot().length === 0)
    assert.equal(alive(child), false)
    await app.empty(shell)
  } finally {
    if (alive(child)) signal(child, 'SIGKILL')
  }
})
