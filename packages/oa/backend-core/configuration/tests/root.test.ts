import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openDataRoot, readHostId } from '../src/root.ts'

test('only new, empty or current private data roots can be used', (t) => {
  const home = realpathSync(mkdtempSync('/tmp/oa-root-'))
  t.after(() => rmSync(home, { recursive: true }))
  process.env.HOME = home
  delete process.env.OA_DATA_ROOT
  assert.throws(() => openDataRoot(), /OA_DATA_ROOT/)
  assert.deepEqual(readdirSync(home), [])
  process.env.OA_DATA_ROOT = 'relative'
  assert.throws(() => openDataRoot(), /绝对路径/)
  const hosts = new Set<string>()
  for (const name of ['new', 'empty']) {
    const root = join(home, name)
    if (name === 'empty') mkdirSync(root, { mode: 0o700 })
    process.env.OA_DATA_ROOT = root
    assert.equal(openDataRoot(), root)
    const marker = join(root, 'oa-root.json')
    assert.equal(statSync(root).mode & 0o777, 0o700)
    assert.equal(statSync(marker).mode & 0o777, 0o600)
    const body = readFileSync(marker, 'utf8')
    const hostId = readHostId(root)
    hosts.add(hostId)
    assert.deepEqual(JSON.parse(body), { formatVersion: 2, channel: 'alpha', createdBy: 'OpenAtelier v3', hostId })
    assert.equal(openDataRoot(), root)
    assert.equal(readFileSync(marker, 'utf8'), body)
  }
  assert.equal(hosts.size, 2)
  for (const [name, data] of Object.entries({
    missing: '{"formatVersion":2,"channel":"alpha"}', broken: '{"formatVersion":2,"channel":"alpha","hostId":123}',
    old: '{"formatVersion":1,"channel":"alpha"}', beta: '{"formatVersion":2,"channel":"beta"}', corrupt: '{', unmarked: 'foreign',
  })) {
    const root = join(home, name)
    mkdirSync(root, { mode: 0o700 })
    const file = name === 'unmarked' ? 'other' : 'oa-root.json'
    writeFileSync(join(root, file), data)
    process.env.OA_DATA_ROOT = root
    assert.throws(() => openDataRoot(), (error: Error) => error.message.includes(root) && error.message.includes('OA_DATA_ROOT'))
    assert.deepEqual(readdirSync(root), [file])
    assert.equal(readFileSync(join(root, file), 'utf8'), data)
  }
})

const contents = '{"formatVersion":2,"channel":"alpha","createdBy":"OpenAtelier v3","hostId":"bc369c5f-b7af-414a-afef-49966bb8297c"}\n'

function directory(t: TestContext) {
  const home = realpathSync(mkdtempSync('/tmp/oa-root-'))
  const root = join(home, 'data')
  mkdirSync(root, { mode: 0o700 })
  process.env.OA_DATA_ROOT = root
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    rmSync(home, { recursive: true })
  })
  return { home, root, marker: join(root, 'oa-root.json') }
}

// Start all three processes at the same directory snapshot, without relying on their startup times.
const launcher = `
  import fs from 'node:fs'
  import { syncBuiltinESMExports } from 'node:module'
  import { openDataRoot } from '../src/root.ts'
  const { HOME, OA_DATA_ROOT } = process.env
  const list = fs.readdirSync
  fs.readdirSync = (dir, ...args) => {
    const entries = list(dir, ...args)
    if (dir === OA_DATA_ROOT) {
      const barrier = HOME + '/ready'
      fs.writeFileSync(barrier + '/' + process.pid, '')
      const wait = new Int32Array(new SharedArrayBuffer(4))
      while (list(barrier).length < 3) Atomics.wait(wait, 0, 0, 5)
    }
    return entries
  }
  syncBuiltinESMExports()
  try {
    const root = openDataRoot()
    process.stdout.write(fs.readFileSync(root + '/oa-root.json'))
  } catch (error) {
    if (error.code !== 'oa:error.forbidden') throw error
    process.stdout.write('refused')
  }
`

for (const foreign of [false, true]) {
  test(`three simultaneous launches ${foreign ? 'leave a foreign directory untouched' : 'publish one complete marker'}`, async (t) => {
    const { home, root, marker } = directory(t)
    if (!foreign) rmSync(root, { recursive: true })
    mkdirSync(join(home, 'ready'))
    const other = join(root, 'other')
    if (foreign) writeFileSync(other, 'unchanged')
    const run = () => new Promise<string>((resolve, reject) => {
      execFile(process.execPath, ['--input-type=module', '-e', launcher], {
        cwd: import.meta.dirname, env: { HOME: home, OA_DATA_ROOT: root }, timeout: 10_000,
      }, (error, stdout) => error ? reject(error) : resolve(stdout))
    })
    const results = await Promise.allSettled([run(), run(), run()])
    const published = foreign ? '' : readFileSync(marker, 'utf8')
    if (!foreign) assert.equal(JSON.parse(published).hostId, readHostId(root))
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
      assert.equal(result.value, foreign ? 'refused' : published)
    }
    assert.deepEqual(readdirSync(home).sort(), ['data', 'ready'])
    assert.deepEqual(readdirSync(root), [foreign ? 'other' : 'oa-root.json'])
    assert.equal(readFileSync(foreign ? other : marker, 'utf8'), foreign ? 'unchanged' : published)
    if (!foreign) assert.equal(statSync(marker).nlink, 1)
  })
}

test('a reader cannot see an empty marker between its creation and its first byte', (t) => {
  const { home, root, marker } = directory(t)
  const write = fs.writeFileSync
  let observed = false
  t.mock.method(fs, 'writeFileSync', (path: string, data: string, options: fs.WriteFileOptions) => {
    write(path, '', options)
    observed = true
    assert.ok(!existsSync(marker))
    assert.deepEqual(readdirSync(root), [])
    write(path, data)
  })
  syncBuiltinESMExports()
  assert.equal(openDataRoot(), root)
  assert.ok(observed)
  assert.equal(JSON.parse(readFileSync(marker, 'utf8')).hostId, readHostId(root))
  assert.deepEqual(readdirSync(home), ['data'])
})

test('a lost link race never replaces or trusts a corrupt winner', (t) => {
  const { home, marker } = directory(t)
  const link = fs.linkSync
  t.mock.method(fs, 'linkSync', (file: string, path: string) => {
    writeFileSync(marker, '{', { mode: 0o600 })
    link(file, path)
  })
  syncBuiltinESMExports()
  assert.throws(() => openDataRoot(), /已损坏/)
  assert.equal(readFileSync(marker, 'utf8'), '{')
  assert.deepEqual(readdirSync(home), ['data'])
})

test('rechecks a marker published before listing', (t) => {
  const { home, root, marker } = directory(t)
  const list = fs.readdirSync
  t.mock.method(fs, 'readdirSync', (dir: string) => {
    if (dir === root && !existsSync(marker)) {
      writeFileSync(marker, contents, { mode: 0o600 })
      mkdirSync(join(root, 'app'))
    }
    return list(dir)
  })
  syncBuiltinESMExports()
  assert.equal(openDataRoot(), root)
  assert.equal(readFileSync(marker, 'utf8'), contents)
  assert.deepEqual(list(home), ['data'])
})

test('a foreign file arriving while the temporary marker is written prevents claiming the directory', (t) => {
  const { home, root } = directory(t)
  const other = join(root, 'other')
  const write = fs.writeFileSync
  t.mock.method(fs, 'writeFileSync', (path: string, data: string, options: fs.WriteFileOptions) => {
    write(path, data, options)
    write(other, 'untouched')
  })
  syncBuiltinESMExports()
  assert.throws(() => openDataRoot(), /非空目录/)
  assert.deepEqual(readdirSync(root), ['other'])
  assert.equal(readFileSync(other, 'utf8'), 'untouched')
  assert.deepEqual(readdirSync(home), ['data'])
})
