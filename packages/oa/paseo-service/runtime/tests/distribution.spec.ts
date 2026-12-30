import {
  closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, vi, type TestContext } from 'vitest'
import { copyDistribution, distribution } from '../src/distribution.ts'
import { openLock, publishLease, recoverLease, secure } from '../src/lease.ts'
import { createPaseoRuntime } from '../src/index.ts'

function fixture(t: TestContext) {
  const base = realpathSync(mkdtempSync('/tmp/oa-cache-'))
  t.onTestFinished(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'data')
  mkdirSync(root, { mode: 0o700 })
  const source = join(base, 'app')
  const server = 'packages/oa/paseo-service/runtime/node_modules/@getpaseo/server/dist/server'
  function write(path: string, text: string) {
    const file = join(source, path)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, text, { mode: 0o700 })
  }
  function version(build: string) {
    write('release.json', JSON.stringify({ version: '1', build }))
    write('node', 'node-' + build)
    write('packages/oa/backend-service/plugin-runtime/lib/worker.js', 'plugin-' + build)
    write('packages/oa/paseo-service/runtime/lib/worker.js', 'worker-' + build)
    const modules = 'packages/oa/paseo-service/runtime/node_modules/@getpaseo/'
    for (const name of ['client', 'protocol', 'server']) {
      write(modules + name + '/package.json', JSON.stringify({ name: '@getpaseo/' + name, version: '0.22.4' }))
    }
    write(modules + 'client/dist/node/index.js', 'client')
    write(modules + 'protocol/dist/provider-config.js', 'protocol')
    write(server + '/server/daemon-instance.js', 'daemon')
    write(server + '/skills/source', 'skill')
    write(server + '/builtin-plugins/source', 'plugin')
    write('packages/peer/file', build)
  }
  version('a')
  symlinkSync('peer/file', join(source, 'packages/late'))
  return { base, source, root, server, version }
}

test('concurrent publication and reuse keep dependencies, plugins and Node isolated from the next build', async (t) => {
  const { source, root, server, version } = fixture(t)
  const load = () => distribution(root, '1+a', source).ready()
  const [first, second] = await Promise.all([load(), load()])
  expect(first).toBeDefined()
  expect(first).toEqual(second)
  const cached = dirname(first!.node)
  expect(readdirSync(join(cached, server, 'builtin-plugins'))).toEqual([])
  expect(existsSync(join(cached, server, 'skills'))).toBe(false)
  const copy = vi.fn(copyDistribution)
  expect(await distribution(root, '1+a', source, copy).ready()).toEqual(first)
  expect(copy).not.toHaveBeenCalled()
  version('b')
  expect(readFileSync(join(cached, 'packages/late'), 'utf8')).toBe('a')
  expect(readFileSync(first!.node, 'utf8')).toBe('node-a')
  expect(readFileSync(first!.worker, 'utf8')).toBe('plugin-a')
  expect(readFileSync(first!.entry, 'utf8')).toBe('worker-a')
})

test('a running daemon keeps its version until a subsequent startup after its lease is free', async (t) => {
  const { root, source, version } = fixture(t)
  const first = await distribution(root, '1+a', source).ready()
  const fd = openLock(join(root, 'paseo.lock'), 'recover')
  version('b')
  try {
    const directory = mkdtempSync(join(root, 'lease-'))
    const stage = { directory, runtime: dirname(first!.node), ownerEndpoint: '', identity: secure(directory, 'directory') }
    publishLease(fd, { ...recoverLease(root, fd), stage })
    await distribution(root, '1+b', source).ready()
    expect(existsSync(first!.entry)).toBe(true)
  } finally { closeSync(fd) }
  await distribution(root, '1+b', source).ready()
  expect(existsSync(dirname(first!.node))).toBe(false)
})

test('an interrupted copy never becomes launchable, even after a restart', async (t) => {
  const { root, source } = fixture(t)
  const started = Promise.withResolvers<void>()
  const cache = distribution(root, '1+a', source, async (_, target, signal) => {
    mkdirSync(target)
    started.resolve()
    return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  const attempt = cache.ready()
  const failed = expect(attempt).rejects.toMatchObject({ code: 'oa:runtime.closed' })
  await started.promise
  const folder = dirname((await cache.programs())!.node)
  expect(existsSync(join(folder, 'packages'))).toBe(false)
  await cache.close()
  await failed
  const leftover = join(dirname(folder), '.placing-2147483647-a1b2c3')
  mkdirSync(join(leftover, 'packages'), { recursive: true })
  const complete = await distribution(root, '1+a', source).ready()
  expect(existsSync(complete!.entry)).toBe(true)
  expect(existsSync(leftover)).toBe(false)
})

test('a full disk reports the cause, leaves tools available and permits retry without restarting', async (t) => {
  const { root, source } = fixture(t)
  let full = true
  const cache = distribution(root, '1+a', source, async (from, to, signal) => {
    if (!full) return copyDistribution(from, to, signal)
    mkdirSync(to)
    throw Object.assign(new Error('private path'), { code: 'ENOSPC' })
  })
  await expect(cache.ready()).rejects.toThrow(/磁盘空间不足/)
  const tools = await cache.programs()
  expect(existsSync(tools!.worker)).toBe(true)
  expect(existsSync(join(dirname(tools!.node), 'packages'))).toBe(false)
  full = false
  expect((await cache.ready())!.node).toBe(tools!.node)
})

test('a foreign link or altered cached executable cannot be published for use', async (t) => {
  const { root, source } = fixture(t)
  const link = join(source, 'packages/foreign')
  symlinkSync(join(source, 'node'), link)
  const cache = distribution(root, '1+a', source)
  await expect(cache.ready()).rejects.toThrow()
  rmSync(link)
  const { node } = (await cache.ready())!
  writeFileSync(node, 'other')
  await expect(distribution(root, '1+a', source).programs()).rejects.toThrow()
})

test('clone succeeds without cp, EXDEV falls back once, ENOSPC does not retry', async (t) => {
  const { source, base } = fixture(t)
  const signal = new AbortController().signal
  for (const code of [0, 18, 45, 28]) {
    const to = join(base, String(code))
    const run = vi.fn(async (command: string) => {
      if (command === '/usr/bin/ruby' && code) return code
      cpSync(source, to, { recursive: true, verbatimSymlinks: true })
      return 0
    })
    const result = copyDistribution(source, to, signal, run)
    if (code === 28) await expect(result).rejects.toThrow(/磁盘空间不足/)
    else expect(await result).toBe(code === 0 ? 'clone' : 'copy')
    expect(run.mock.calls.map(([command]) => command)).toEqual(code === 18 || code === 45 ? ['/usr/bin/ruby', '/bin/cp'] : ['/usr/bin/ruby'])
  }
})

test('slow copy outlasts the startup deadline without starting the guard early or retrying', async (t) => {
  const { root, source } = fixture(t)
  const started = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  const copy = vi.fn(async (from: string, to: string, signal: AbortSignal) => {
    started.resolve()
    await proceed.promise
    return copyDistribution(from, to, signal)
  })
  const cache = distribution(root, '1+a', source, copy)
  const start = vi.fn(async () => { throw new Error('stop at host boundary') })
  const service = createPaseoRuntime({
    dataRoot: root, workspacePath: source, timeoutMs: 50,
    host: { get: async () => null, start, stop: async () => {}, release: async () => {} },
    async launch() {
      const files = await cache.ready()
      return { distribution: files!, agents: { providers: {} }, environment: { HOME: root, PATH: '/usr/bin' } }
    },
  })
  const waiting = Promise.allSettled([service.start(), service.start()])
  await started.promise
  await new Promise(resolve => setTimeout(resolve, 100))
  expect(start).not.toHaveBeenCalled()
  expect((await cache.programs())!.node).toBeDefined()
  proceed.resolve()
  const results = await waiting
  expect(results.every(r => r.status === 'rejected' && r.reason.code === 'oa:runtime.connection')).toBe(true)
  expect(start).toHaveBeenCalledTimes(1)
  expect(copy).toHaveBeenCalledTimes(1)
  await service.close()
  await cache.close()
})

test('a package identified only by directory cannot start from workspace symlinks', async (t) => {
  const { base, root } = fixture(t)
  const app = join(base, 'Example.app/Contents/Resources/server')
  mkdirSync(app, { recursive: true })
  const cache = distribution(root, 'unknown:package:1:2', app)
  await expect(cache.ready()).rejects.toMatchObject({ code: 'oa:runtime.installation' })
  await expect(cache.programs()).rejects.toMatchObject({ code: 'oa:runtime.installation' })
  expect(existsSync(join(root, 'run'))).toBe(false)
  expect(await distribution(root, '0.1.0', base).ready()).toBeUndefined()
})
