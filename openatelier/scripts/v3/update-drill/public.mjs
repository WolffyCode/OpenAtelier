/** Install a public, unmodified release in a disposable GitHub-hosted macOS account. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { alive, identity } from '../../../../packages/oa/backend-core/guard/src/index.ts'
import { assertRunning, background, handedOver, serviceReady } from './background.mjs'
import { standIn } from './answer.mjs'
import { seal } from './prepare.mjs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { deployment } from '../../../apps/web/tests/deployment.ts'
import { betaVersion, readNotes, requireBetaPush, verifyAssets } from '../../../apps/desktop/scripts/assets.mjs'
import { verifyApp } from '../../../apps/desktop/scripts/sign.mjs'
import { macUpdateConfig } from '../../../apps/desktop/scripts/packaged-update-feed.mjs'
import { archiveName, feed, manifest, releaseUrl } from '../../../apps/desktop/src/updates/electron-updater/address.mjs'
import { about, checkTerminal, connect, startTerminal } from './window.mjs'
import { verifyOffer } from './offer.mjs'
import { assertInstaller, failedAt, installerSteps, recorder, until } from './proof.mjs'

const firstRelease = {
  version: '0.1.0',
  build: 'ad9126aced',
  digest: '438c9b0b0c45dd155ae106e7b4808b0194eda42bc55fc383946c268a35f3730d',
}
const released = process.argv[2] === '--released'
const publishedUpdate = {
  version: '0.1.1',
  build: 'a859bd6cdc',
  digest: 'a4f28e0173cf942551515165f2ab9b04b8b3afdcfe402e37b59090f636f55095',
}
const product = JSON.parse(readFileSync(new URL('../../../apps/desktop/product.json', import.meta.url), 'utf8'))

function requireHosted(env) {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.arch, 'arm64')
  assert.equal(env.GITHUB_ACTIONS, 'true')
  assert.equal(env.OA_RUNNER_CLASS, 'github-hosted')
  if (released) {
    assert.equal(env.GITHUB_REPOSITORY, 'WolffyCode/OpenAtelier')
    assert.equal(env.GITHUB_EVENT_NAME, 'push')
    assert.equal(env.GITHUB_REF, 'refs/heads/oa-verify-beta-0.1.1')
    assert.equal(betaVersion(), publishedUpdate.version)
  } else requireBetaPush(env)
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

/** Only a running new guard can issue this login. Never relaunch the desktop or repair an unsuccessful update. */
async function attachedPage(installed, guard) {
  const server = join(installed, 'Contents/Resources/server')
  const code = `
    import { openApplication } from './openatelier/apps/web/lib/application.js'
    import { openDataRoot } from './packages/oa/backend-core/configuration/lib/root.js'
    import { join } from 'node:path'
    const opened = await openApplication(join(openDataRoot(), 'desktop.json'), () => {})
    if (opened.state !== 'focused' || opened.guard.pid !== Number(process.argv[1])) throw new Error('Expected running guard')
    process.stdout.write(opened.reply)
  `
  const url = execFileSync(join(server, 'node'), ['--input-type=module', '-e', code, String(guard.pid)], {
    cwd: server, env: { HOME: homedir(), PATH: '/usr/bin:/bin' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
  })
  assert.equal(new URL(url).hostname, '127.0.0.1')
  const { chromium } = createRequire(join(process.cwd(), 'packages/oa/frontend/browser-test/package.json'))('playwright-core')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(url)
  await page.locator('.stage').waitFor()
  await page.waitForFunction(() => document.querySelector('.oa-disconnect')?.hidden)
  return { browser, page }
}

function desktopProcess(installed) {
  const executable = join(installed, 'Contents/MacOS', product.productName)
  const entries = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,comm='], { encoding: 'utf8' })
  const matching = entries.trim().split('\n').map(line => /^\s*(\d+)\s+(.+)$/.exec(line)).filter(row => row?.[2] === executable)
  assert.ok(matching.length <= 1)
  return matching.length ? identity(Number(matching[0][1])) : undefined
}

async function upgrade({ root, installed, first, current, version, build, proof, step, record, conversation }) {
  const { page, browser } = first
  const initial = await until(() => desktopProcess(installed))
  const installer = join(homedir(), 'Library/Caches', product.identifier + '.ShipIt', 'ShipIt_stderr.log')
  assert.ok(!existsSync(installer))
  const log = () => existsSync(installer) ? readFileSync(installer, 'utf8') : ''
  step('original-terminal')
  const terminal = await startTerminal(page, root)
  const shell = identity(terminal.pid)
  step('original-answer')
  const cli = await conversation.start(page)
  const before = await background(root)

  step('public-offer')
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  await page.locator('[data-id="oa:app.settings"]').first().click()
  await page.getByRole('treeitem', { name: '关于', exact: true }).click()
  const card = page.locator('[data-oa-update]')
  await card.getByText(firstRelease.version + ' · Beta', { exact: true }).waitFor()
  const offer = page.locator('[data-oa-update="available"]')
  await until(async () => {
    if (await offer.isVisible()) return true
    const check = card.getByRole('button', { name: /^(检查更新|再试)$/ })
    if (await check.isVisible()) {
      await check.click()
      await delay(5000)
    }
  }, 120_000)
  await card.screenshot({ path: join(proof, 'offer.png') })
  await verifyOffer(card, version, current.size, readNotes(version))
  step('desktop-download')
  await button(card, '下载').click()
  const ready = button(card, '重启并安装…')
  await ready.waitFor({ timeout: 450_000 })
  await ready.click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('heading', { name: '重启并安装 ' + version + '？', exact: true }).waitFor()
  await dialog.screenshot({ path: join(proof, 'confirmation.png') })
  const sent = conversation.unfinished()
  step('native-installation')
  await button(dialog, '重启并安装').click().catch(() => assert.ok(page.isClosed() || !browser.isConnected()))
  await until(() => !alive(initial) && !browser.isConnected(), 180_000)
  step('installer-log')
  await until(() => installerSteps(log()).includes('launched'), 420_000)
  assertInstaller(log(), installed)
  step('automatic-relaunch', installerSteps(log()))
  const reopened = await until(() => desktopProcess(installed))
  assert.notEqual(reopened.pid, initial.pid)
  step('guard-handover')
  const after = await handedOver(root, before, {
    checkOriginal() {
      assertRunning(reopened, shell, cli)
      conversation.unfinished()
    },
    observe: stage => record(stage, 'passed'),
  })
  step('verify-installed-code')
  verifyInstalled(installed, version, build)
  const reference = join(root, 'reference')
  mkdirSync(reference)
  execFileSync('/usr/bin/ditto', ['-xk', current.zip, reference])
  assert.equal(seal(installed), seal(join(reference, product.productName + '.app')))
  assert.ok(alive(reopened) && alive(shell))
  step('connect-to-relaunched-host')
  const next = await attachedPage(installed, after.guard)
  assert.deepEqual(await background(root), after)
  step('terminal-continuity')
  await checkTerminal(next.page, root, terminal)
  assert.ok(alive(shell))
  step('answer-continuity')
  await conversation.finish(next.page, sent)
  step('service-handover')
  await until(() => {
    assertRunning(reopened, shell, after.guard, after.backend)
    return !alive(before.service) && !alive(cli)
  })
  record('old-service-and-cli-exited', 'passed')
  const readyHost = await serviceReady(root, after, () => {
    assertRunning(reopened, shell, after.guard, after.backend)
    assert.ok(!alive(before.service) && !alive(cli))
  }, stage => record(stage, 'passed'))
  assert.deepEqual(readyHost.guard, after.guard)
  assert.deepEqual(readyHost.backend, after.backend)
  assert.notEqual(readyHost.service.pid, before.service.pid)
  step('same-agent-follow-up')
  await conversation.follow(next.page)
  assert.deepEqual(await background(root), readyHost)
  assert.ok(alive(reopened))
  step('installed-version')
  await next.page.locator('[data-id="oa:app.settings"]').first().click()
  await next.page.getByRole('treeitem', { name: '关于', exact: true }).click()
  const installedCard = next.page.locator('[data-oa-update]')
  await installedCard.getByText(version + ' · Beta', { exact: true }).waitFor()
  await installedCard.screenshot({ path: join(proof, 'installed.png') })
  await button(next.page, '退出…').click()
  await button(next.page, '结束并退出').click()
  await until(() => !alive(shell) && !alive(readyHost.guard) && !alive(readyHost.backend) && !alive(readyHost.service))
  await next.browser.close()
}

async function run() {
  requireHosted(process.env)
  process.umask(0o077)
  const { GITHUB_SHA, RUNNER_TEMP, OA_ZIP_SHA256 } = process.env
  const baseline = process.argv[2] === '--baseline'
  if (baseline) assert.equal(betaVersion(), '0.1.1')
  const version = baseline ? firstRelease.version : betaVersion()
  const digest = released ? publishedUpdate.digest : baseline ? firstRelease.digest : OA_ZIP_SHA256
  assert.match(digest, /^[a-f0-9]{64}$/)
  const proof = join(RUNNER_TEMP, 'proof')
  assert.match(readFileSync(join(proof, 'session.log'), 'utf8'), /^console=true gui=true display=true /)
  const record = recorder(join(proof, 'events.jsonl'), GITHUB_SHA)
  let phase = 'public-download'
  record(phase, 'started')
  function step(name, details = []) {
    record(phase, 'passed', details)
    phase = name
    record(phase, 'started')
  }
  let desktop
  try {
    const root = mkdtempSync('/private/tmp/oa-public-')
    const current = await fetchPublished(root, version, digest)
    step('public-feed')
    await confirmFeed(current.yaml)
    step('signed-installation')
    const updating = version === '0.1.1'
    const firstBeta = updating
      ? await fetchPublished(root, firstRelease.version, firstRelease.digest)
      : current
    const apps = join(homedir(), 'Applications')
    mkdirSync(apps, { recursive: true })
    const installed = join(apps, product.productName + '.app')
    assert.ok(!existsSync(installed))
    execFileSync('/usr/bin/ditto', ['-xk', firstBeta.zip, apps])
    verifyInstalled(installed, updating ? firstRelease.version : version, updating || baseline ? firstRelease.build : GITHUB_SHA.slice(0, 10))
    const { data, dataRoot, home } = configure(root, installed)
    let conversation
    if (updating) {
      rmdirSync(dataRoot)
      symlinkSync(data, dataRoot)
      for (const file of ['received', 'sent', 'reply']) assert.ok(!existsSync(join(home, file)))
      conversation = standIn(root, home, { total: 480, ms: 500 })
    }
    step('launch')
    const profile = join(root, 'profile')
    mkdirSync(profile)
    execFileSync('/usr/bin/open', ['-g', '-n', '--env', 'OA_CLIENT_USER_DATA=' + profile, installed, '--args', '--use-mock-keychain', '--user-data-dir=' + profile,
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { stdio: 'ignore', timeout: 30_000 })
    step('desktop-connection')
    const { page, browser } = await connect(process.cwd(), root)
    desktop = page
    if (updating) {
      const build = released ? publishedUpdate.build : GITHUB_SHA.slice(0, 10)
      await upgrade({ root, installed, first: { page, browser }, current, version, build, proof, step, record, conversation })
      record(phase, 'passed')
      return
    }
    step('installed-version')
    const card = await about(page, version)
    await card.screenshot({ path: join(proof, 'installed.png') })
    await page.getByRole('button', { name: '退出…', exact: true }).click()
    await page.getByRole('button', { name: '结束并退出', exact: true }).click().catch(() => assert.ok(page.isClosed()))
    await until(() => !browser.isConnected())
    record(phase, 'passed')
  } catch (error) {
    const details = failedAt(error)
    if (error?.name === 'TimeoutError' || error?.message === 'Deadline exceeded') details.push('timeout')
    if (error?.code === 'ERR_ASSERTION') details.push('assertion')
    if (error?.message === 'Service failed during handover') details.push('service-failure')
    if (error?.message === 'Backend failed during handover') details.push('backend-failure')
    if (released && ['guard-handover', 'installer-log'].includes(phase)) {
      try {
        verifyInstalled(join(homedir(), 'Applications', product.productName + '.app'), publishedUpdate.version, publishedUpdate.build)
        details.push('installed-signature-and-version-match')
      } catch { details.push('installed-code-unverified') }
    }
    if (desktop && !desktop.isClosed()) {
      try {
        const card = desktop.locator('[data-oa-update]')
        if (await card.isVisible()) {
          const state = await card.getAttribute('data-oa-update')
          if (/^[a-z-]+$/.test(state)) details.push('state-' + state)
          await card.screenshot({ path: join(proof, 'failure.png'), animations: 'disabled', timeout: 5000 })
        }
      } catch { details.push('capture-unavailable') }
    }
    const log = join(homedir(), 'Library/Caches', product.identifier + '.ShipIt', 'ShipIt_stderr.log')
    if (existsSync(log)) details.push(...installerSteps(readFileSync(log, 'utf8')))
    record(phase, 'failed', details)
    process.exitCode = 1
  }
}

run().then(() => process.exit(process.exitCode ?? 0), error => {
  console.error('Hosted test setup failed', ...failedAt(error))
  process.exit(1)
})
