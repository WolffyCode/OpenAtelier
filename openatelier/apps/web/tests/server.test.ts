import { spawnSync } from 'node:child_process'
/** Deployment and authentication checks with a disposable private instance and no real provider. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { LocalConfiguration } from '@openatelier/backend-core-paseo-bridge'
import { startWeb } from '../src/server.ts'
import { fonts } from '../src/assets.ts'

function fixture(t: TestContext, family?: 'claude' | 'codex') {
  const root = mkdtempSync('/tmp/oa-web-')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dataRoot = root + '/data'
  const workspacePath = root + '/work'
  const executablePath = root + '/bin'
  for (const path of [dataRoot, workspacePath, executablePath]) mkdirSync(path, { mode: 0o700 })
  for (const id of ['codex', 'claude']) {
    writeFileSync(executablePath + '/' + id, '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  }
  const file = root + '/local.json'
  const template: LocalConfiguration = JSON.parse(readFileSync(new URL('../local.example.json', import.meta.url), 'utf8'))
  const providerSource = root + '/providers.json'
  const selected = template.providers.filter(entry => !family || entry.family === family)
  assert.equal(selected.length, family ? 1 : 2)
  process.env.OA_DATA_ROOT = dataRoot
  const settings = { ...template, workspacePath, executablePath, providerSource, providers: selected }
  const providers = Object.fromEntries(template.providers.map(({ id, family, model }) => [id, {
    enabled: true, extends: family, label: 'private-' + id,
    models: [{ id: model, label: 'Test', isDefault: true }],
    env: family === 'claude'
      ? { ANTHROPIC_AUTH_TOKEN: 'synthetic-alpha', ANTHROPIC_BASE_URL: 'https://alpha.invalid' }
      : { OPENAI_API_KEY: 'synthetic-beta', OPENAI_BASE_URL: 'https://beta.invalid' },
  }]))
  writeFileSync(providerSource, JSON.stringify({ agents: { providers } }), { mode: 0o600 })
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 })
  return { root, file, settings }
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
    JSON.stringify({ ...settings, providerSource: undefined }),
    JSON.stringify({ ...settings, providerSource: 'relative.json' }),
    JSON.stringify({ ...settings, providers: [{ ...settings.providers[0], model: 'wrong' }] }),
    JSON.stringify({ ...settings, providers: [{ ...settings.providers[0], family: 'codex' }] })]) {
    writeFileSync(file, text)
    await assert.rejects(startWeb(file), { code: /^oa:error\.(invalid|forbidden)$/ })
  }
  assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/paseo'))
})

test('an unsigned Codex command prevents both single-provider and mixed deployments from starting', async t => {
  for (const family of ['codex', undefined] as const) {
    const { file, settings } = fixture(t, family)
    const code = process.platform === 'darwin' ? 'oa:error.invalid' : 'oa:error.unsupported'
    await assert.rejects(startWeb(file), { code })
    assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/home/.codex'))
    assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/paseo'))
    assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/paseo.lock'))
  }
})

test('loopback serves only the page, bundle, fonts and licenses and consumes each launch once', async t => {
  const { file, settings } = fixture(t, 'claude')
  const app = await startWeb(file)
  const { origin } = app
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
    const privateValues = [settings.providerSource, 'providerSource', 'synthetic-alpha', 'synthetic-beta',
      'https://alpha.invalid', 'https://beta.invalid']
    assert.ok(privateValues.every(value => !document.includes(value)))
    for (const path of ['/chat.js', ...fonts.map(name => '/fonts/' + name)]) {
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
      '/fonts/', '/%2e%2e%2flocal.json', '/chat.js.map']) {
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
  } finally {
    await Promise.all([app.close(), app.close()])
  }
  assert.throws(() => app.issueLaunchUrl(), { code: 'oa:error.offline' })
  assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/paseo.lock'))
  assert.ok(!existsSync(process.env.OA_DATA_ROOT! + '/paseo/paseo.pid'))
  await assert.rejects(fetch(origin))
})

test('startup reports the invalid data root, reason and recovery in a single line', t => {
  const { root, file, settings } = fixture(t, 'claude')
  rmSync(settings.providerSource)
  const directory = root + '/data'
  writeFileSync(directory + '/other', 'not ours')
  for (const [path, reason] of [[directory, 'oa-root.json'], ['relative-data', '绝对路径']] as const) {
    const result = spawnSync(process.execPath, [new URL('../lib/start.js', import.meta.url).pathname, file], {
      encoding: 'utf8', env: { HOME: root, OA_DATA_ROOT: path },
    })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /^[^\r\n]+\n$/u)
    assert.doesNotMatch(result.stderr, /    at /u)
    assert.ok(result.stderr.includes(path) && result.stderr.includes(reason) && result.stderr.includes('OA_DATA_ROOT'))
  }
})
