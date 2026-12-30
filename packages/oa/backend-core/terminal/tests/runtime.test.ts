import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import {
  appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { identity } from '@openatelier/backend-core-guard'
import { terminalProtocol } from '../src/protocol.ts'

const lib = join(import.meta.dirname, '../lib')
const bundle = join(lib, 'terminal-app')
const native = `node_modules/node-pty/prebuilds/${process.platform}-${process.arch}`

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-runtime-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, copies: join(root, 'run/terminal-app') }
}

test('the built terminal runs outside the installation with only built-ins and its local node-pty', (t) => {
  const { root } = fixture(t)
  assert.ok(existsSync(join(bundle, 'worker.mjs')), 'missing terminal bundle')
  cpSync(bundle, join(root, 'isolated'), { recursive: true })
  const directory = join(root, 'isolated')
  const source = readFileSync(join(directory, 'worker.mjs'), 'utf8')
  const imports = [...source.matchAll(/(?:\brequire\w*(?:\.resolve)?\(|\bfrom\s*|\bimport\s*\()\s*"([^"]+)"/g)]
  assert.deepEqual([...new Set(imports.map(match => match[1]!).filter(name => !isBuiltin(name)))], ['node-pty'])
  assert.deepEqual(readdirSync(join(directory, 'node_modules')), ['node-pty'])
  assert.deepEqual(readdirSync(join(directory, 'node_modules/node-pty/prebuilds')), [`${process.platform}-${process.arch}`])
  assert.deepEqual(readdirSync(join(directory, native)).sort(), ['pty.node', 'spawn-helper'])
  const probe = `
    import { registerHooks, isBuiltin } from 'node:module'
    import { pathToFileURL } from 'node:url'
    const here = pathToFileURL(process.cwd() + '/').href
    registerHooks({ resolve(id, context, next) {
      const resolved = next(id, context)
      if (!isBuiltin(id) && resolved.url !== here + 'worker.mjs' && !resolved.url.startsWith(here + 'node_modules/node-pty/')) {
        throw Error('unexpected dependency ' + id)
      }
      return resolved
    } })
    const worker = await import('./worker.mjs')
    await worker.start({ root: process.cwd(), previousExit: null, args: ['test'] })
    await worker.stop()
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: directory, env: { HOME: root, OA_DATA_ROOT: root }, encoding: 'utf8', timeout: 8000,
  })
  assert.equal(result.status, 0, result.stderr.slice(-1200))
})

test('runtime identity covers the bundle, JS loader, native library and executable, independent of the install path', async (t) => {
  const { root } = fixture(t)
  const { runtimeHash } = await import('../src/runtime.ts')
  const copy = join(root, 'another')
  cpSync(bundle, copy, { recursive: true })
  const digest = readFileSync(bundle + '.sha256', 'utf8').trim()
  assert.equal(runtimeHash(copy), digest)
  for (const file of ['worker.mjs', 'node_modules/node-pty/lib/index.js', `${native}/pty.node`, `${native}/spawn-helper`]) {
    appendFileSync(join(copy, file), 'x')
    assert.notEqual(runtimeHash(copy), digest, file)
    cpSync(join(bundle, file), join(copy, file))
  }
})

test('development runs in place, installed workers have a private copy reused across launches', async (t) => {
  const { root, copies } = fixture(t)
  const { terminalRuntime, runtimeHash } = await import('../src/runtime.ts')
  const dev = terminalRuntime(root, false)
  assert.equal(dev.program, join(bundle, 'worker.mjs'))
  assert.ok(!existsSync(copies))
  const result = terminalRuntime(root, true)
  const hash = readFileSync(bundle + '.sha256', 'utf8').trim()
  assert.equal(result.version, `${terminalProtocol}-${hash}`)
  assert.equal(result.program, join(copies, result.version, 'worker.mjs'))
  const directory = dirname(result.program)
  assert.equal(runtimeHash(directory), hash)
  for (const name of ['', ...readdirSync(directory, { recursive: true, encoding: 'utf8' })]) {
    const stat = statSync(join(directory, name))
    assert.equal(stat.mode & 0o777, stat.isDirectory() || name.endsWith('spawn-helper') ? 0o700 : 0o600, name)
  }
  const inode = statSync(result.program).ino
  assert.deepEqual(terminalRuntime(root, true), result)
  assert.equal(statSync(result.program).ino, inode)
})

test('损坏的程序、缺失的原生库和失去执行权限的辅助程序均从原包重新复制', async (t) => {
  const { root, copies } = fixture(t)
  const { terminalRuntime, runtimeHash } = await import('../src/runtime.ts')
  const runtime = terminalRuntime(root, true)
  const directory = dirname(runtime.program)
  const helper = join(directory, native, 'spawn-helper')
  for (const damage of [
    () => appendFileSync(runtime.program, 'broken'),
    () => rmSync(join(directory, native, 'pty.node')),
    () => chmodSync(helper, 0o600),
  ]) {
    damage()
    assert.deepEqual(terminalRuntime(root, true), runtime)
    assert.equal(runtimeHash(directory), runtimeHash(bundle))
    assert.equal(statSync(helper).mode & 0o777, 0o700)
    assert.deepEqual(readdirSync(copies), [runtime.version])
  }
})

test('重做副本时写满或改名失败，旧文件仍在原处，重试可以修复', async (t) => {
  const { root, copies } = fixture(t)
  const { terminalRuntime, runtimeHash } = await import('../src/runtime.ts')
  const runtime = terminalRuntime(root, true)
  writeFileSync(runtime.program, 'damaged')
  const script = `
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    import { terminalRuntime } from './src/runtime.ts'
    const operation = process.argv[1]
    const original = fs[operation]
    let injected = false
    fs[operation] = (from, to, ...rest) => {
      if (!injected && (operation === 'writeFileSync' || to === process.argv[2])) {
        injected = true
        throw Object.assign(new Error('full'), { code: 'ENOSPC' })
      }
      return original(from, to, ...rest)
    }
    syncBuiltinESMExports()
    try { terminalRuntime(process.env.HOME, true) } catch (error) { process.stdout.write(error.code) }
  `
  for (const operation of ['writeFileSync', 'renameSync']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, operation, dirname(runtime.program)], {
      cwd: dirname(lib), env: { HOME: root, OA_DATA_ROOT: root }, encoding: 'utf8', timeout: 8000,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'ENOSPC')
    assert.equal(readFileSync(runtime.program, 'utf8'), 'damaged')
    assert.deepEqual(readdirSync(copies), [runtime.version])
  }
  assert.deepEqual(terminalRuntime(root, true), runtime)
  assert.equal(runtimeHash(dirname(runtime.program)), runtimeHash(bundle))
})

test('simultaneous copies after a killed writer publish exactly one complete worker', async (t) => {
  const { root, copies } = fixture(t)
  const script = `
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    import { terminalRuntime } from './lib/runtime.js'
    const write = fs.writeFileSync
    fs.writeFileSync = (...args) => {
      write(...args)
      if (process.argv[1] === 'interrupt') process.kill(process.pid, 'SIGKILL')
    }
    syncBuiltinESMExports()
    process.stdout.write(terminalRuntime(process.env.HOME, true).version)
  `
  const env = { HOME: root, OA_DATA_ROOT: root }
  const args = ['--input-type=module', '-e', script]
  const killed = spawnSync(process.execPath, [...args, 'interrupt'], { env, cwd: dirname(lib) })
  assert.equal(killed.signal, 'SIGKILL')
  assert.ok(readdirSync(copies).every(name => name.startsWith('.')))
  const run = () => new Promise<string>((resolve, reject) => {
    execFile(process.execPath, args, { cwd: dirname(lib), env }, (error, text) => error ? reject(error) : resolve(text))
  })
  const [one, two] = await Promise.all([run(), run()])
  assert.equal(one, two)
  assert.deepEqual(readdirSync(copies), [one])
  const { runtimeHash } = await import('../src/runtime.ts')
  assert.equal(runtimeHash(join(copies, one)), runtimeHash(bundle))
})

test('清理前任一登记读不全就全部保留，登记齐全后再删无主副本', async (t) => {
  const { root, copies } = fixture(t)
  const { terminalRuntime, pruneRuntimes } = await import('../src/runtime.ts')
  const { version } = terminalRuntime(root, true)
  const registered = '1-' + 'a'.repeat(64)
  const spare = '1-' + 'b'.repeat(64)
  for (const name of [registered, spare]) mkdirSync(join(copies, name))
  const run = join(root, 'run/terminal')
  mkdirSync(run)
  const entry = { ...identity(process.pid), path: join(run, '12345678.sock'),
    protocol: 1, version: registered, token: 'private', shells: [] }
  writeFileSync(join(run, '12345678.json'), JSON.stringify(entry))
  const file = join(run, 'abcdef12.json')
  for (const [path, content] of [
    [file, '{'],
    [file, JSON.stringify({ ...entry, path: join(run, 'abcdef12.sock'), version: null })],
    [file, JSON.stringify({ ...entry, path: join(run, 'abcdef12.sock'), version: 'invalid' })],
    [file + '.pending', '{'],
  ] as const) {
    writeFileSync(path, content)
    await pruneRuntimes(root, version)
    assert.deepEqual(readdirSync(copies).sort(), [version, registered, spare].sort())
    rmSync(path)
  }
  writeFileSync(join(run, '12345678.json'), JSON.stringify({ ...entry, started: 'Tue Jan 01 00:00:00 2019' }))
  await pruneRuntimes(root, version)
  assert.deepEqual(readdirSync(copies).sort(), [version, registered].sort())
})

test('cleanup keeps the active and registered copies and leaves unrelated files alone', async (t) => {
  const { root, copies } = fixture(t)
  const { terminalRuntime, pruneRuntimes } = await import('../src/runtime.ts')
  const { version } = terminalRuntime(root, true)
  const old = '1-' + 'a'.repeat(64)
  const unused = '1-' + 'b'.repeat(64)
  for (const name of [old, unused, 'other']) mkdirSync(join(copies, name))
  const run = join(root, 'run/terminal')
  mkdirSync(run, { recursive: true })
  const record = join(run, '12345678.json')
  writeFileSync(record, JSON.stringify({ ...identity(process.pid), path: join(run, '12345678.sock'),
    version: old, protocol: 1, token: 'private', shells: [] }))
  await pruneRuntimes(root, version)
  assert.deepEqual(readdirSync(copies).sort(), [version, old, 'other'].sort())
  rmSync(record)
  await pruneRuntimes(root, version)
  assert.deepEqual(readdirSync(copies).sort(), [version, 'other'].sort())
})
