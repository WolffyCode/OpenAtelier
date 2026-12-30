import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
/** Deployment and authentication checks with a disposable private instance and no real provider. */
import assert from 'node:assert/strict'
import { chmodSync, closeSync, constants, existsSync, mkdtempSync, openSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { startWeb } from '../src/server.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'
import { fonts } from '../src/assets.ts'

function fixture(t: TestContext, family?: 'claude' | 'codex') {
  const root = mkdtempSync('/tmp/oa-web-')
  t.after(() => discard(root))
  const { file, settings, executablePath, keys } = deployment(root, family)
  isolatedLogin(root, executablePath)
  return { root, file, settings, keys }
}

test('only a private regular file with valid backend settings can start the service', async t => {
  const { root, file, settings } = fixture(t)
  const link = root + '/link'
  symlinkSync(file, link)
  writeFileSync(root + '/public', JSON.stringify(settings))
  chmodSync(root + '/public', 0o644)
  await assert.rejects(startWeb(root + '/public'), { code: 'oa:error.forbidden' })
  for (const path of ['relative.json', root, link, root + '/missing']) {
    await assert.rejects(startWeb(path), { code: /^oa:error\.(invalid|forbidden)$/ })
  }
  for (const text of ['{', JSON.stringify({ ...settings, env: {} }),
    JSON.stringify({ ...settings, workspacePath: process.env.OA_DATA_ROOT! }),
    JSON.stringify({ ...settings, executablePath: '/tmp' }),
    JSON.stringify({ ...settings, providerSource: 'relative.json' }),
    JSON.stringify({ ...settings, providers: [{ ...settings.providers[0], model: 123 }] }),
    JSON.stringify({ ...settings, providers: [{ ...settings.providers[0], family: 'unknown' }] })]) {
    writeFileSync(file, text)
    await assert.rejects(startWeb(file), { code: /^oa:error\.(invalid|forbidden)$/ })
  }
  assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/paseo'))
})

test('a local Codex command can be selected alongside another family without changing the login home', async t => {
  for (const family of ['codex', undefined] as const) {
    const { file } = fixture(t, family)
    const app = await startWeb(file)
    try {
      assert.equal((await fetch(app.origin)).status, 200)
      assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/home'))
    } finally { await app.close() }
  }
})

test('loopback serves only the page, bundle, fonts and licenses and consumes each launch once', async t => {
  const { file, settings, keys } = fixture(t, 'claude')
  const app = await startWeb(file)
  const { origin } = app
  const pidFile = process.env.OA_DATA_ROOT! + '/paseo/paseo.pid'
  try {
    const html = await fetch(origin + '/?oa:chat')
    assert.equal(html.status, 200)
    const policy = html.headers.get('Content-Security-Policy')
    assert.ok(policy?.includes("default-src 'none'"))
    assert.ok(policy?.includes("script-src 'self'"))
    assert.ok(policy?.includes("font-src 'self'"))
    assert.ok(policy?.includes("frame-ancestors 'none'"))
    assert.ok(policy?.includes('ws://' + new URL(origin).host))
    assert.equal(html.headers.get('Cache-Control'), 'no-store')
    const document = await html.text()
    assert.ok(document.includes('src="/chat.js"'))
    assert.ok(!document.includes('oa:access') && !document.includes(process.env.OA_DATA_ROOT!))
    const privateValues = [settings.providerSource, 'providerSource', ...keys,
      'https://alpha.invalid', 'https://beta.invalid']
    assert.ok(privateValues.every(value => !document.includes(value)))
    const parts = readdirSync(new URL('../lib/public/chunks/', import.meta.url))
    assert.ok(parts.length)
    for (const path of ['/chat.js', ...parts.map(name => '/chunks/' + name), ...fonts.map(name => '/fonts/' + name)]) {
      const response = await fetch(origin + path)
      assert.equal(response.status, 200)
      const content = Buffer.from(await response.arrayBuffer())
      assert.ok(content.length > 1024)
      assert.ok(privateValues.every(value => !content.includes(value)))
      const head = await fetch(origin + path, { method: 'HEAD' })
      assert.equal(head.status, 200)
      assert.equal(await head.text(), '')
    }
    for (const path of ['/local.json', '/providers.json', '/local.example.json', '/start.js', '/browser-meta.json',
      '/fonts/', '/chunks/', '/chunks/none.js', '/%2e%2e%2flocal.json', '/chat.js.map']) {
      assert.equal((await fetch(origin + path)).status, 404)
    }
    assert.equal((await fetch(origin, { headers: { Origin: 'https://example.invalid' } })).status, 403)
    const launch = new URL(app.issueLaunchUrl())
    const key = launch.hash.slice('#oa:access='.length)
    const exchange = () => fetch(origin + '/oa:wire/' + launch.port, {
      method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + key },
    })
    const first = await exchange()
    assert.equal(first.status, 204)
    assert.ok(first.headers.get('set-cookie')?.includes('HttpOnly; SameSite=Strict'))
    assert.equal((await exchange()).status, 401)
    // It starts only after the login environment has been read.
    await t.waitFor(() => assert.ok(existsSync(pidFile)), { timeout: 15_000 })
  } finally {
    await Promise.all([app.close(), app.close()])
  }
  assert.throws(() => app.issueLaunchUrl(), { code: 'oa:error.offline' })
  const lock = process.env.OA_DATA_ROOT! + '/paseo.lock'
  assert.ok(existsSync(lock))
  const exclusive = 0x20 // Darwin O_EXLOCK is not exposed by node:fs.
  closeSync(openSync(lock, constants.O_RDONLY | exclusive | constants.O_NONBLOCK))
  assert.ok(!existsSync(pidFile))
  await assert.rejects(fetch(origin))
})

test('startup reports the invalid data root, reason and recovery in a single line', t => {
  const { root, file, settings } = fixture(t, 'claude')
  rmSync(settings.providerSource)
  const directory = root + '/data'
  writeFileSync(directory + '/other', 'not ours')
  for (const [path, reason] of [[directory, 'oa-root.json'], ['relative-data', '绝对路径']] as const) {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, '../lib/start.js'), file], {
      encoding: 'utf8', env: { HOME: root, OA_DATA_ROOT: path },
    })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /^[^\r\n]+\n$/u)
    assert.doesNotMatch(result.stderr, /    at /u)
    assert.ok(result.stderr.includes(path) && result.stderr.includes(reason) && result.stderr.includes('OA_DATA_ROOT'))
  }
})
