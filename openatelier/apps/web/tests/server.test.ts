/** Deployment and authentication checks with a disposable private instance and no real provider. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { startWeb } from '../src/server.ts'
import { fonts } from '../src/assets.ts'

function fixture(t: TestContext) {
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
  const settings = { dataRoot, workspacePath, executablePath, providers: [{ id: 'codex', model: null }] }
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
    JSON.stringify({ ...settings, workspacePath: settings.dataRoot })]) {
    writeFileSync(file, text)
    await assert.rejects(startWeb(file), { code: /^oa:error\.(invalid|forbidden)$/ })
  }
  assert.ok(!existsSync(settings.dataRoot + '/paseo'))
})

test('loopback serves only the page, bundle, fonts and licenses and consumes each launch once', async t => {
  const { file, settings } = fixture(t)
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
    assert.ok(!document.includes('oa:access') && !document.includes(settings.dataRoot))
    for (const path of ['/chat.js', ...fonts.map(name => '/fonts/' + name)]) {
      const response = await fetch(origin + path)
      assert.equal(response.status, 200)
      assert.ok((await response.arrayBuffer()).byteLength > 1024)
      const head = await fetch(origin + path, { method: 'HEAD' })
      assert.equal(head.status, 200)
      assert.equal(await head.text(), '')
    }
    for (const path of ['/local.json', '/local.example.json', '/start.js', '/browser-meta.json',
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
  assert.ok(!existsSync(settings.dataRoot + '/paseo.lock'))
  assert.ok(!existsSync(settings.dataRoot + '/paseo/paseo.pid'))
  await assert.rejects(fetch(origin))
})
