/** Install a public, unmodified release in a disposable GitHub-hosted macOS account. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { deployment } from '../../../apps/web/tests/deployment.ts'
import { readNotes, verifyAssets, versionOf } from '../../../apps/desktop/scripts/assets.mjs'
import { verifyApp } from '../../../apps/desktop/scripts/sign.mjs'
import { macUpdateConfig } from '../../../apps/desktop/scripts/packaged-update-feed.mjs'
import { archiveName, feed, manifest, releaseUrl, repository } from '../../../apps/desktop/src/updates/electron-updater/address.mjs'
import { about, connect } from './window.mjs'
import { failedAt, recorder, until } from './proof.mjs'

const product = JSON.parse(readFileSync(new URL('../../../apps/desktop/product.json', import.meta.url), 'utf8'))

function requireHosted(env) {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.arch, 'arm64')
  assert.equal(env.GITHUB_ACTIONS, 'true')
  assert.equal(env.OA_RUNNER_CLASS, 'github-hosted')
  assert.equal(env.GITHUB_REPOSITORY, repository)
  assert.equal(env.GITHUB_EVENT_NAME, 'push')
  assert.ok(!env.OA_MAC_SIGNING_P12 && !env.OA_MAC_SIGNING_P12_PASSWORD && !env.PASEO_HOME && !env.OA_DATA_ROOT)
  assert.equal(execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), env.GITHUB_SHA)
}

async function fetchPublished(root, version, digest) {
  const directory = join(root, version)
  mkdirSync(directory)
  for (const file of [archiveName(version), manifest, 'SHA256SUMS']) {
    execFileSync('/usr/bin/curl', ['--fail', '--silent', '--location', '--proto', '=https', '--proto-redir', '=https',
      '--retry', '4', '--retry-all-errors', '--output', join(directory, file), releaseUrl(version) + file], { stdio: 'ignore', timeout: 360_000 })
  }
  const assets = await verifyAssets(directory, version, digest, readNotes(version))
  console.log('Public ZIP SHA-256', version, assets.digest)
  return assets
}

async function confirmFeed(yaml) {
  // A public CDN may still be showing the prior revision after the branch has advanced.
  for (let i = 0; i < 40; i++) {
    const response = await fetch(feed + manifest + '?noCache=' + Date.now(), { signal: AbortSignal.timeout(30_000) })
    if (response.ok && await response.text() === yaml) return
    await delay(10_000)
  }
  throw new Error('Feed did not advance')
}

function verifyInstalled(installed, version, build) {
  verifyApp(installed, product, product.certificateSha1)
  const resources = join(installed, 'Contents/Resources')
  const read = file => readFileSync(join(resources, file), 'utf8')
  assert.deepEqual(JSON.parse(read('server/release.json')), { version, build })
  assert.equal(JSON.parse(read('app/package.json')).version, version)
  assert.equal(read('app-update.yml'), macUpdateConfig(feed, product.identifier))
  assert.equal(JSON.parse(read('server/packages/oa/backend-core/configuration/package.json')).oaChannel, 'beta')
}

function configure(root, installed) {
  const { dataRoot, file } = deployment(root, 'claude')
  const home = homedir()
  const data = join(home, '.oa/v3-beta')
  assert.ok(!existsSync(data))
  const server = join(installed, 'Contents/Resources/server')
  const code = "import { openDataRoot } from './packages/oa/backend-core/configuration/lib/root.js'; process.stdout.write(openDataRoot())"
  assert.equal(execFileSync(join(server, 'node'), ['--input-type=module', '-e', code], {
    cwd: server, env: { HOME: home }, encoding: 'utf8',
  }), data)
  writeFileSync(join(data, 'desktop.json'), readFileSync(file), { mode: 0o600, flag: 'wx' })
  return { data, dataRoot, home }
}

async function run() {
  requireHosted(process.env)
  process.umask(0o077)
  const { GITHUB_REF, GITHUB_SHA, RUNNER_TEMP, OA_ZIP_SHA256 } = process.env
  const version = versionOf(GITHUB_REF)
  const proof = join(RUNNER_TEMP, 'proof')
  assert.match(readFileSync(join(proof, 'session.log'), 'utf8'), /^console=true gui=true display=true /)
  const record = recorder(join(proof, 'events.jsonl'), GITHUB_SHA)
  let phase = 'public-download'
  record(phase, 'started')
  function step(name) {
    record(phase, 'passed')
    phase = name
    record(phase, 'started')
  }
  try {
    const root = mkdtempSync('/private/tmp/oa-public-')
    const current = await fetchPublished(root, version, OA_ZIP_SHA256)
    step('public-feed')
    await confirmFeed(current.yaml)
    step('signed-installation')
    const apps = join(homedir(), 'Applications')
    mkdirSync(apps, { recursive: true })
    const installed = join(apps, product.productName + '.app')
    assert.ok(!existsSync(installed))
    execFileSync('/usr/bin/ditto', ['-xk', current.zip, apps])
    verifyInstalled(installed, version, GITHUB_SHA.slice(0, 10))
    configure(root, installed)
    step('launch')
    const profile = join(homedir(), 'Library/Application Support', product.productName)
    assert.ok(!existsSync(profile))
    symlinkSync(profile, join(root, 'profile'))
    execFileSync('/usr/bin/open', ['-g', '-n', installed, '--args', '--use-mock-keychain',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { stdio: 'ignore', timeout: 30_000 })
    const { page, browser } = await connect(process.cwd(), root)
    step('installed-version')
    const card = await about(page, version)
    await card.screenshot({ path: join(proof, 'installed.png') })
    await page.getByRole('button', { name: '退出…', exact: true }).click()
    await page.getByRole('button', { name: '结束并退出', exact: true }).click().catch(() => assert.ok(page.isClosed()))
    await until(() => !browser.isConnected())
    record(phase, 'passed')
  } catch (error) {
    record(phase, 'failed', failedAt(error))
    process.exitCode = 1
  }
}

run().then(() => process.exit(process.exitCode ?? 0), error => {
  console.error('Hosted test setup failed', ...failedAt(error))
  process.exit(1)
})
