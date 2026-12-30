import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { startGateway, type Gateway } from '../src/index.ts'
import { WebSocket } from 'ws'
import { openLogin } from '../src/login.ts'
import { openSessions } from '../src/sessions.ts'
import { endpoint, fake, noFiles } from './fixture.ts'

function fixture(t: TestContext) {
  const dataRoot = realpathSync(mkdtempSync('/tmp/oa-login-'))
  const file = join(dataRoot, 'login.json')
  const gateways: Gateway[] = []
  t.after(async () => {
    await Promise.all(gateways.map(gateway => gateway.close()))
    rmSync(dataRoot, { recursive: true })
  })
  const { backend } = fake()
  async function open(resume: boolean | (() => boolean) = false) {
    const resumeLogin = typeof resume === 'function' ? resume : () => resume
    const gateway = await startGateway({ backend: () => backend, files: noFiles, dataRoot, resumeLogin })
    gateways.push(gateway)
    return gateway
  }
  return { open, dataRoot, file, read: () => JSON.parse(readFileSync(file, 'utf8')) }
}

test('the next gateway uses the recorded loopback port and replaces a busy one', async (t) => {
  const { open, read, file } = fixture(t)
  const first = await open()
  const port = Number(new URL(first.origin).port)
  assert.equal(read().port, port)
  assert.equal(lstatSync(file).mode & 0o777, 0o600)
  await first.close()
  const second = await open()
  assert.equal(second.origin, first.origin)
  await second.close()
  const occupant = createServer()
  occupant.listen(port, '127.0.0.1')
  await once(occupant, 'listening')
  t.after(() => { occupant.close() })
  const replacement = await open()
  assert.notEqual(replacement.origin, first.origin)
  assert.equal(read().port, Number(new URL(replacement.origin).port))
  await replacement.close()
  assert.equal((await open()).origin, replacement.origin)
})

for (const kind of ['invalid', 'permissions', 'symlink', 'hardlink', 'directory']) {
  test(`login file: ${kind} cannot block startup or redirect the write`, async (t) => {
    const { open, dataRoot, file, read } = fixture(t)
    const other = join(dataRoot, 'untouched')
    const secret = crypto.randomUUID()
    writeFileSync(other, secret, { mode: 0o600 })
    if (kind === 'symlink') symlinkSync(other, file)
    else if (kind === 'hardlink') linkSync(other, file)
    else if (kind === 'directory') mkdirSync(file)
    else {
      writeFileSync(file, secret, { mode: 0o600 })
      if (kind === 'permissions') chmodSync(file, 0o644)
    }
    const warning = t.mock.method(console, 'warn', () => {})
    const gateway = await open()
    assert.equal(readFileSync(other, 'utf8'), secret)
    assert.equal(readdirSync(dataRoot).filter(name => name.startsWith('.login-')).length, 0)
    const reason = kind === 'invalid' ? '登录记录内容无效' : '登录记录不是本人独用的普通文件'
    const expected = [[reason + '，不沿用原登录。']]
    if (kind === 'directory') {
      expected.push(['登录记录无法写入，本次只在内存中保存。'])
      assert.ok(lstatSync(file).isDirectory())
    } else {
      assert.ok(lstatSync(file).isFile())
      assert.equal(lstatSync(file).mode & 0o777, 0o600)
      assert.equal(read().port, Number(new URL(gateway.origin).port))
    }
    assert.deepEqual(warning.mock.calls.map(call => call.arguments), expected)
  })
}

const lifetime = 12 * 60 * 60 * 1000

async function login(gateway: Gateway) {
  const ticket = new URL(gateway.issueLaunchUrl()).hash.slice('#oa:access='.length)
  const response = await fetch(endpoint(gateway), {
    method: 'POST', headers: { Connection: 'close', Origin: gateway.origin, Authorization: 'Bearer ' + ticket },
  })
  assert.equal(response.status, 204)
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  const value = cookie.split('=')[1]!
  return { cookie, ticket, value, hash: createHash('sha256').update(value).digest('hex') }
}

async function verify(gateway: Gateway, cookie: string) {
  const response = await fetch(endpoint(gateway), { method: 'POST', headers: { Connection: 'close', Origin: gateway.origin, Cookie: cookie } })
  return response.status
}

async function page(gateway: Gateway, cookie: string) {
  const ws = new WebSocket(endpoint(gateway), { origin: gateway.origin, headers: { Cookie: cookie } })
  await once(ws, 'open')
  const hello = { type: 'oa:hello', protocol: 'oa:1' }
  ws.send(JSON.stringify(hello))
  assert.deepEqual(JSON.parse(String((await once(ws, 'message'))[0])), hello)
  return ws
}

async function leave(ws: WebSocket) {
  const closed = once(ws, 'close')
  ws.close()
  await closed
}

test('only hashes and deadlines survive a resume; a fresh launch forgets them but not the port', async (t) => {
  const { open, file, read } = fixture(t)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const first = await open()
  const a = await login(first)
  const b = await login(first)
  const ticket = first.issueLaunchUrl()
  await first.close()
  const port = Number(new URL(first.origin).port)
  assert.deepEqual(read(), { port, sessions: [a, b].map(({ hash }) => ({ hash, expires: now + lifetime })) })
  const saved = readFileSync(file, 'utf8')
  for (const token of [a.value, a.ticket, b.value, b.ticket, new URL(ticket).hash.slice('#oa:access='.length)]) {
    assert.equal(saved.includes(token), false)
  }
  const resumed = await open(true)
  assert.equal(resumed.origin, first.origin)
  assert.equal(await verify(resumed, a.cookie), 204)
  assert.equal(await verify(resumed, b.cookie), 204)
  assert.equal(await verify(resumed, `oa_session_${port}=${a.hash}`), 401)
  const stolen = await fetch(endpoint(resumed), { method: 'POST', headers: {
    Connection: 'close', Origin: resumed.origin, Authorization: 'Bearer ' + new URL(ticket).hash.slice('#oa:access='.length),
  } })
  assert.equal(stolen.status, 401)
  await resumed.close()
  const fresh = await open()
  assert.equal(fresh.origin, first.origin)
  assert.deepEqual(read(), { port, sessions: [] })
  assert.equal(await verify(fresh, a.cookie), 401)
  await fresh.close()
  assert.equal(await verify(await open(true), b.cookie), 401)
})

test('a port change revokes the old credential, including under the new cookie name and after restart', async (t) => {
  const { open, read } = fixture(t)
  const first = await open()
  const { cookie, value } = await login(first)
  await first.close()
  const busy = createServer()
  busy.listen(Number(new URL(first.origin).port), '127.0.0.1')
  await once(busy, 'listening')
  t.after(() => { busy.close() })
  const next = await open(true)
  const port = Number(new URL(next.origin).port)
  assert.notEqual(next.origin, first.origin)
  assert.deepEqual(read(), { port, sessions: [] })
  assert.equal(await verify(next, cookie), 401)
  const renamed = `oa_session_${port}=${value}`
  assert.equal(await verify(next, renamed), 401)
  const valid = await login(next)
  await next.close()
  const resumed = await open(true)
  assert.equal(await verify(resumed, renamed), 401)
  assert.equal(await verify(resumed, valid.cookie), 204)
})

test('a login does not resume when the grace period ends before the port is bound again', async (t) => {
  const { open, read } = fixture(t)
  const first = await open()
  const port = Number(new URL(first.origin).port)
  const { cookie } = await login(first)
  await first.close()
  // An open page keeps calling its old address, whoever answers there.
  const received: (string | undefined)[] = []
  const stranger = createHttpServer((req, res) => {
    received.push(req.headers.cookie)
    res.writeHead(500).end()
  })
  stranger.listen(port, '127.0.0.1')
  await once(stranger, 'listening')
  await verify(first, cookie)
  assert.deepEqual(received, [cookie])
  await new Promise(resolve => stranger.close(resolve))
  const answers = [true, false]
  const late = await open(() => answers.shift()!)
  assert.deepEqual(answers, [])
  assert.equal(late.origin, first.origin)
  assert.deepEqual(read(), { port, sessions: [] })
  assert.equal(await verify(late, cookie), 401)
  await late.close()
  assert.equal(await verify(await open(true), cookie), 401)
})

test('a single minute sweep renews connected sessions only, the last page starts twelve idle hours', async (t) => {
  const { open, read } = fixture(t)
  const start = Date.now()
  let now = start
  t.mock.method(Date, 'now', () => now)
  t.mock.timers.enable({ apis: ['setInterval'] })
  const gateway = await open()
  const a = await login(gateway)
  const b = await login(gateway)
  const first = await page(gateway, a.cookie)
  const second = await page(gateway, a.cookie)
  now += 30_000
  await leave(first)
  assert.equal(read().sessions[0].expires, start + lifetime)
  now += 30_000
  t.mock.timers.tick(60_000)
  assert.deepEqual(read().sessions, [{ hash: a.hash, expires: now + lifetime }, { hash: b.hash, expires: start + lifetime }])
  now = start + lifetime
  t.mock.timers.tick(60_000)
  assert.equal(await verify(gateway, b.cookie), 401)
  assert.equal(await verify(gateway, a.cookie), 204)
  second.send(JSON.stringify({ type: 'oa:ping' }))
  assert.deepEqual(JSON.parse(String((await once(second, 'message'))[0])), { type: 'oa:pong' })
  now += 1234
  await leave(second)
  await t.waitFor(() => assert.deepEqual(read().sessions, [{ hash: a.hash, expires: now + lifetime }]))
  await gateway.close()
  now += lifetime - 1
  const resumed = await open(true)
  assert.equal(await verify(resumed, a.cookie), 204)
  now++
  assert.equal(await verify(resumed, a.cookie), 401)
  assert.deepEqual(read().sessions, [])
})

test('expired records are discarded before accepting a request, a write failure falls back to memory', async (t) => {
  const { open, file, read } = fixture(t)
  const first = await open()
  const { cookie } = await login(first)
  await first.close()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + lifetime)
  const resumed = await open(true)
  assert.deepEqual(read().sessions, [])
  assert.equal(await verify(resumed, cookie), 401)
  rmSync(file)
  mkdirSync(file)
  const warn = t.mock.method(console, 'warn', () => {})
  const current = await login(resumed)
  assert.equal(await verify(resumed, current.cookie), 204)
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['登录记录无法写入，本次只在内存中保存。']])
})

test('a new launch retires existing sessions before even attempting to listen', async (t) => {
  const { open, dataRoot, read } = fixture(t)
  const first = await open()
  await login(first)
  const port = Number(new URL(first.origin).port)
  await first.close()
  const busy = createServer()
  busy.listen(port, '127.0.0.1')
  await once(busy, 'listening')
  t.after(() => { busy.close() })
  await assert.rejects(startGateway({ backend: () => fake().backend, files: noFiles, dataRoot, port }), { code: 'EADDRINUSE' })
  assert.deepEqual(read(), { port, sessions: [] })
})

test('corrupt session data cannot authorize a cookie or disclose it through a warning', async (t) => {
  const { open, file, read } = fixture(t)
  const first = await open()
  const { value } = await login(first)
  await first.close()
  const record = read()
  record.sessions.push({ hash: value, expires: Date.now() + lifetime })
  writeFileSync(file, JSON.stringify(record))
  const warn = t.mock.method(console, 'warn', () => {})
  const next = await open(true)
  const port = Number(new URL(next.origin).port)
  assert.equal(await verify(next, `oa_session_${port}=${value}`), 401)
  assert.deepEqual(read(), { port, sessions: [] })
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['登录记录内容无效，不沿用原登录。']])
})

test('only the last page changes the idle deadline on disconnect', (t) => {
  const { dataRoot, read } = fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const sessions = openSessions(openLogin(dataRoot, () => false), 54321)
  t.after(() => sessions.close())
  const token = crypto.randomUUID()
  sessions.issue(token)
  const first = sessions.lookup(token)!.connect()!
  const second = sessions.lookup(token)!.connect()!
  const original = read()
  now += 1000
  first()
  assert.deepEqual(read(), original)
  now += 1000
  second()
  assert.equal(read().sessions[0].expires, now + lifetime)
})

test('repeated six-hour client logins keep the open page and prune expired replacements across a restart', async (t) => {
  const { open, read } = fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  t.mock.timers.enable({ apis: ['setInterval'] })
  const gateway = await open()
  const original = await login(gateway)
  const connected = await page(gateway, original.cookie)
  let latest = original
  // Exercise more renewals than the gateway's concurrent login limit.
  for (let i = 0; i < 130; i++) {
    now += lifetime / 2
    t.mock.timers.tick(60_000)
    latest = await login(gateway)
    assert.equal(read().sessions.length, Math.min(i + 2, 3))
  }
  assert.equal(await verify(gateway, original.cookie), 204)
  await leave(connected)
  await gateway.close()
  const resumed = await open(true)
  assert.equal(await verify(resumed, latest.cookie), 204)
  now += lifetime
  assert.equal(await verify(resumed, original.cookie), 401)
  assert.equal(await verify(resumed, latest.cookie), 401)
  assert.deepEqual(read().sessions, [])
})

/** Refuses to replace login.json, and to remove it as well if asked. */
function refuse(t: TestContext, removal: boolean) {
  const { renameSync, rmSync: remove } = fs
  const refused = (code: string) => { throw Object.assign(new Error(code), { code }) }
  fs.renameSync = (from, to) => String(to).endsWith('/login.json') ? refused('ENOSPC') : renameSync(from, to)
  if (removal) fs.rmSync = (path, options) => String(path).endsWith('/login.json') ? refused('EPERM') : remove(path, options)
  syncBuiltinESMExports()
  function repair() {
    Object.assign(fs, { renameSync, rmSync: remove })
    syncBuiltinESMExports()
  }
  t.after(repair)
  return repair
}

async function occupy(t: TestContext, port: number) {
  const server = createServer()
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const release = () => new Promise<void>(resolve => server.close(() => resolve()))
  t.after(() => { server.close() })
  return release
}

for (const change of ['a fresh start', 'a new port', 'a late start']) {
  for (const removal of [false, true]) {
    test(`${change} cannot leave old logins behind when login.json refuses ${removal ? 'removal too' : 'the write'}`, async (t) => {
      const { open, file, dataRoot } = fixture(t)
      const first = await open()
      const port = Number(new URL(first.origin).port)
      const old = await login(first)
      await first.close()
      const release = change === 'a new port' ? await occupy(t, port) : undefined
      const answers = [true, false]
      const resume = { 'a fresh start': false, 'a new port': true, 'a late start': () => answers.shift() ?? false }[change]
      const warn = t.mock.method(console, 'warn', () => {})
      const repair = refuse(t, removal)
      if (removal) {
        await assert.rejects(open(resume), {
          code: 'oa:error.unavailable',
          message: `${dataRoot} 里的旧登录没法作废：login.json 写不进（ENOSPC），也删不掉（EPERM）。请检查磁盘空间和文件权限，再打开一次`,
        })
        await release?.()
        // The refused start must not keep the port.
        await (await occupy(t, port))()
        assert.ok(readFileSync(file, 'utf8').includes(old.hash))
        return
      }
      const next = await open(resume)
      assert.equal(await verify(next, old.cookie), 401)
      const current = await login(next)
      assert.equal(await verify(next, current.cookie), 204)
      assert.equal(existsSync(file), false)
      assert.deepEqual(warn.mock.calls.map(call => call.arguments), [['登录记录无法写入，本次只在内存中保存。']])
      await next.close()
      repair()
      await release?.()
      const resumed = await open(true)
      const value = `oa_session_${new URL(resumed.origin).port}=${old.value}`
      assert.equal(await verify(resumed, value), 401)
    })
  }
}
