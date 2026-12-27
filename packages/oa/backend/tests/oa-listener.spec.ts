import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { listenOa } from '../src/oa/index.ts'
import { messages } from '../src/oa/locales.ts'
import { fixture } from './oa-fixture.ts'

test('a permissive directory is restricted and the published socket is live and private', async (context) => {
  const f = fixture(context)
  chmodSync(f.run, 0o755)
  expect(await f.start()).toBe(f.path)
  expect(statSync(f.run).mode & 0o777).toBe(0o700)
  expect(statSync(f.path).mode & 0o777).toBe(0o600)
  expect(statSync(f.file).mode & 0o777).toBe(0o600)
  expect(await f.command('unregistered')).toMatchObject({ kind: 'done', exitCode: 1 })
})

test('a 103-byte path works, an extra byte is refused even for short multibyte names', async (context) => {
  const f = fixture(context)
  const count = 103 - Buffer.byteLength(f.path) - 4
  const root = join(f.root, '云' + 'x'.repeat(count))
  const stop = await listenOa({ ...f.parts, root })
  await stop()
  expect(existsSync(join(root, 'run/backend.json'))).toBe(false)
  await expect(listenOa({ ...f.parts, root: root + 'x' })).rejects.toThrow(messages.longPath)
  expect(existsSync(join(root + 'x', 'run/backend.json'))).toBe(false)
})

test('a live owner survives a second start and stale command homes wait for the next owner', async (context) => {
  const f = fixture(context)
  const stale = join(f.run, 'c-stale')
  mkdirSync(stale)
  const keep = join(f.run, 'other')
  mkdirSync(keep)
  await f.start()
  expect(existsSync(stale)).toBe(false)
  expect(existsSync(keep)).toBe(true)
  const { home } = await f.offer()
  await expect(listenOa(f.parts)).rejects.toThrow(messages.inUse)
  expect(existsSync(home)).toBe(true)
  expect(await f.command('unknown')).toMatchObject({ exitCode: 1 })
})

test('a refused leftover socket is reclaimed but a regular file is never removed', async (context) => {
  const f = fixture(context)
  writeFileSync(f.path, 'keep')
  await expect(listenOa(f.parts)).rejects.toThrow()
  expect(readFileSync(f.path, 'utf8')).toBe('keep')
  const old = createServer()
  old.listen(join(f.run, 'stale'))
  await once(old, 'listening')
  renameSync(join(f.run, 'stale'), f.path)
  await old[Symbol.asyncDispose]()
  expect(await f.start()).toBe(f.path)
})

test('disposal cannot remove another publication even when the address is reused', async (context) => {
  const f = fixture(context)
  const stop = await listenOa(f.parts)
  const next = join(f.run, 'next')
  writeFileSync(next, readFileSync(f.file))
  renameSync(next, f.file)
  await stop()
  expect(existsSync(f.file)).toBe(true)
})

test('only one well-formed line up to 4 MiB is read, counted in bytes', async (context) => {
  const f = fixture(context)
  await f.start()
  const make = (arg: string) => JSON.stringify({ argv: ['ls', arg], cwd: f.root })
  const padding = 4 * 1024 * 1024 - Buffer.byteLength(make('字'))
  const line = make('字' + 'a'.repeat(padding))
  expect(await f.send(line + '\n' + make('again') + '\n')).toContain('"forward"')
  expect(await f.send(line + ' \n')).toBe('')
  for (const data of ['{', 'null', '{}', '{"argv":[0],"cwd":"/"}', '{"argv":[],"cwd":"relative"}']) {
    expect(await f.send(data + '\n')).toBe('')
  }
  expect(f.connect).toHaveBeenCalledTimes(1)
})

test('a slow sender cannot renew the five-second deadline with another byte', { timeout: 9000 }, async (context) => {
  const f = fixture(context)
  const socket = createConnection(await f.start())
  await once(socket, 'connect')
  const ended = once(socket, 'close')
  const start = performance.now()
  socket.write('{')
  await delay(2500)
  socket.write(' ')
  await ended
  expect(performance.now() - start).toBeGreaterThanOrEqual(4900)
  expect(performance.now() - start).toBeLessThan(7000)
  expect(f.connect).not.toHaveBeenCalled()
})

test('claimed ownership cannot authorize a blocked command or a target selector', async (context) => {
  const f = fixture(context)
  await f.start()
  for (const argv of [['plugin', 'install'], ['agent', 'open', 'id'], ['daemon', 'stop'], ['ls', '--host=other'], ['unknown']]) {
    const response = await f.send(JSON.stringify({ kind: 'forward', argv, cwd: f.root }) + '\n')
    expect(JSON.parse(response)).toMatchObject({ kind: 'done', exitCode: 1 })
  }
  expect(f.openChannel).not.toHaveBeenCalled()
  expect(f.connect).not.toHaveBeenCalled()
})
