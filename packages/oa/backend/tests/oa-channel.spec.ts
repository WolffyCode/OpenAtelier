import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createConnection, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { WebSocketServer } from 'ws'
import { expect, test, vi } from 'vitest'
import { fixture } from './oa-fixture.ts'

async function bytes(socket: Socket, input: Buffer) {
  const reply = once(socket, 'data')
  socket.write(input)
  const output: unknown = (await reply)[0]
  expect(output).toEqual(input)
}

test('only one client claims the private socket and the command directory disappears on disconnect', async (context) => {
  const f = fixture(context)
  await f.start()
  const { home, lock, pid } = await f.offer()
  expect(statSync(home).mode & 0o777).toBe(0o700)
  expect(statSync(lock.listen).mode & 0o777).toBe(0o600)
  expect(statSync(pid).mode & 0o777).toBe(0o600)
  expect(lock.ownerEndpoint === 'unix://' + lock.listen).toBe(true)
  expect(f.openChannel).not.toHaveBeenCalled()
  const client = createConnection(lock.listen)
  await bytes(client, Buffer.from([0, 255, 13, 10]))
  const second = createConnection(lock.listen)
  await once(second, 'error')
  expect(f.openChannel).toHaveBeenCalledTimes(1)
  client.destroy()
  await vi.waitFor(() => { expect(existsSync(home)).toBe(false) })
})

test('the other peer closes when the channel ends', async (context) => {
  const f = fixture(context)
  const channel = new PassThrough()
  f.openChannel.mockResolvedValue({ channel, process: f.record })
  await f.start()
  const { home, lock } = await f.offer()
  const client = createConnection(lock.listen)
  await bytes(client, Buffer.from('test'))
  const stopped = once(client, 'close')
  channel.destroy()
  await stopped
  expect(existsSync(home)).toBe(false)
})

test('no bytes cross if a different supervisor answers the channel request', async (context) => {
  const f = fixture(context)
  const channel = new PassThrough()
  const written = vi.spyOn(channel, 'write')
  f.openChannel.mockResolvedValue({ channel, process: { ...f.record, pid: f.record.pid + 1 } })
  await f.start()
  const { lock } = await f.offer()
  const client = createConnection(lock.listen)
  const closed = new Promise<void>((resolve) => { client.once('close', () => { resolve() }) })
  client.on('error', (error) => { expect('code' in error && error.code).toMatch(/^(EPIPE|ECONNRESET)$/u) })
  client.write('must never arrive')
  await closed
  expect(f.openChannel).toHaveBeenCalledOnce()
  expect(channel.destroyed).toBe(true)
  expect(written).not.toHaveBeenCalled()
  expect(client.bytesRead).toBe(0)
})

test('twenty simultaneous commands receive independent channels and leave no command homes', async (context) => {
  const f = fixture(context)
  await f.start()
  const paths = new Set<string>()
  await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const { lock } = await f.offer()
    paths.add(lock.listen)
    const client = createConnection(lock.listen)
    await bytes(client, Buffer.from(String(i)))
    client.destroy()
  }))
  expect(paths.size).toBe(20)
  expect(f.openChannel).toHaveBeenCalledTimes(20)
  await vi.waitFor(() => { expect(readdirSync(f.run).filter(name => name.startsWith('c-'))).toEqual([]) })
})

test('an unclaimed socket in a shorter private path expires after fifteen seconds', { timeout: 21_000 }, async (context) => {
  const f = fixture(context)
  const root = join(f.root, 'x'.repeat(102 - Buffer.byteLength(f.path)))
  const path = await f.start({ ...f.parts, root })
  const socket = createConnection(path)
  socket.write(JSON.stringify({ argv: ['ls'], cwd: root }) + '\n')
  let result = ''
  for await (const chunk of socket) result += String(chunk)
  const { home } = JSON.parse(result) as { home: string }
  const { readFileSync } = await import('node:fs')
  const lock = JSON.parse(readFileSync(join(home, 'paseo.pid'), 'utf8')) as { listen: string }
  expect(dirname(lock.listen) === home).toBe(false)
  expect(statSync(dirname(lock.listen)).mode & 0o777).toBe(0o700)
  const start = performance.now()
  await vi.waitFor(() => { expect(existsSync(home)).toBe(false) }, { timeout: 18_000, interval: 100 })
  expect(performance.now() - start).toBeGreaterThan(14_500)
  expect(existsSync(dirname(lock.listen))).toBe(false)
  expect(f.openChannel).not.toHaveBeenCalled()
})

test('the official CLI uses owner IPC and omits an ambient password from the upgrade and first message', async (context) => {
  const f = fixture(context)
  const upstream = join(f.root, 'fake')
  const { createServer } = await import('node:http')
  const http = createServer()
  const ws = new WebSocketServer({ server: http })
  const password = 'synthetic-password'
  const firstPacket = new Promise<boolean>((resolve) => {
    ws.once('connection', (socket, request) => {
      socket.once('message', (data) => {
        const packet = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(new Uint8Array(data))
        resolve(JSON.stringify(request.headers).includes(password) || packet.includes(password))
        socket.terminate()
      })
    })
  })
  http.listen(upstream)
  await once(http, 'listening')
  context.onTestFinished(async () => {
    for (const socket of ws.clients) socket.terminate()
    ws.close()
    await http[Symbol.asyncDispose]()
  })
  f.openChannel.mockImplementation(async () => ({ process: f.record, channel: createConnection(upstream) }))
  await f.start()
  const { home } = await f.offer()
  const cli = createRequire(new URL('../../oa-cli/package.json', import.meta.url)).resolve('@getpaseo/cli/dist/index.js')
  const child = spawn(process.execPath, [cli, 'ls'], {
    cwd: f.root, stdio: 'ignore', timeout: 4000,
    env: { HOME: f.root, TMPDIR: f.root, PATH: '/usr/bin:/bin', PASEO_HOME: home, PASEO_PASSWORD: password },
  })
  const closed = once(child, 'close')
  await closed
  expect(f.openChannel).toHaveBeenCalledOnce()
  expect(await firstPacket).toBe(false)
})

test('an offline kernel reports only safe diagnostics and cannot issue a home', async (context) => {
  const f = fixture(context)
  const kernel = {
    ...f.kernel, status: { state: 'offline', reason: 'failed', logTail: ['last diagnostic', 'password=synthetic'] } as const,
    process: undefined,
  }
  f.connect.mockRejectedValue(new Error('offline'))
  await f.start({ ...f.parts, kernel })
  const result = await f.command('ls')
  expect(result).toMatchObject({ kind: 'done', exitCode: 1 })
  expect(result.kind === 'done' && result.stderr).toContain('last diagnostic')
  expect(JSON.stringify(result)).not.toContain('synthetic')
  expect(f.openChannel).not.toHaveBeenCalled()
})

for (const size of [20_000, 5_000_000]) {
  test('a slow reader receives all ' + String(size) + ' bytes before normal EOF', async (context) => {
    const f = fixture(context)
    await f.start()
    const { lock } = await f.offer()
    const payload = Buffer.alloc(size, 0x61)
    const source = new PassThrough()
    f.openChannel.mockResolvedValue({ channel: source, process: f.record })
    const client = createConnection(lock.listen)
    await once(client, 'connect')
    source.end(payload)
    await new Promise(resolve => setTimeout(resolve, 300))
    const received: Buffer[] = []
    for await (const chunk of client) {
      if (Buffer.isBuffer(chunk)) received.push(chunk)
    }
    expect(Buffer.concat(received).equals(payload)).toBe(true)
  })
}
