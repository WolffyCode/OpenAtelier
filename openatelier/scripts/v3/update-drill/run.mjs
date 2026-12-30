/** Hosted macOS only. One launch. No driver-side installation, retry, quit or relaunch during the update. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { alive, identity } from '../../../../packages/oa/backend-core/guard/src/index.ts'
import { deployment } from '../../../apps/web/tests/deployment.ts'
import { verifyApp } from '../../../apps/desktop/scripts/sign.mjs'
import { standIn } from './answer.mjs'
import { background, handedOver, stopped } from './background.mjs'
import { createFeed } from './feed.mjs'
import { from, prepare, seal, to } from './prepare.mjs'
import { assertInstaller, assertRelaunch, events, failedAt, installerSteps, recorder, until } from './proof.mjs'
import { startTerminal, checkTerminal, connect, download, finish } from './window.mjs'

// Four minutes of counting. Installation starts in the first of them, on a slow runner in the second.
const answer = { total: 480, ms: 500 }

function hosted(env) {
  assert.equal(process.platform, 'darwin')
  assert.equal(process.arch, 'arm64')
  assert.equal(env.GITHUB_ACTIONS, 'true')
  assert.equal(env.OA_RUNNER_CLASS, 'github-hosted')
  assert.equal(env.GITHUB_REPOSITORY, 'WolffyCode/OpenAtelier')
  assert.equal(env.GITHUB_EVENT_NAME, 'push')
  assert.match(env.GITHUB_REF, /^refs\/heads\/oa-v3-update-drill-[a-zA-Z0-9._-]+$/)
  assert.ok(!env.OA_MAC_SIGNING_P12 && !env.OA_MAC_SIGNING_P12_PASSWORD && !env.OA_INDEX_SIGNING_KEY)
  assert.equal(execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), env.GITHUB_SHA)
}

/** The job that the installer submits to launchd, in whichever domain of this user. */
function jobs(label) {
  return ['gui', 'user'].map(domain => domain + '/' + process.getuid() + '/' + label).filter((service) => {
    const { status } = spawnSync('/bin/launchctl', ['print', service], { stdio: 'ignore', timeout: 5000 })
    assert.ok(status !== null)
    return status === 0
  })
}

function assertVersion(installed, version, build, expectedSeal) {
  const release = JSON.parse(readFileSync(join(installed, 'Contents/Resources/server/release.json'), 'utf8'))
  assert.deepEqual(release, { version, build })
  assert.equal(seal(installed), expectedSeal)
}

async function drill() {
  hosted(process.env)
  process.umask(0o077)
  const { RUNNER_TEMP: temporary, GITHUB_SHA: sha } = process.env
  const work = join(temporary, 'build/prepared')
  const proof = join(temporary, 'proof')
  assert.match(readFileSync(join(proof, 'session.log'), 'utf8'), /^console=true gui=true display=true /)
  const record = recorder(join(proof, 'events.jsonl'), sha)
  let phase = 'prepare'
  function step(name) {
    record(phase, 'passed')
    phase = name
    record(phase, 'started')
  }
  record(phase, 'started')
  const root = mkdtempSync('/private/tmp/oa-drill-')
  const name = 'oadrill' + randomBytes(8).toString('hex')
  const product = { name, productName: name, identifier: 'local.openatelier.' + name }
  const applications = join(homedir(), 'Applications')
  mkdirSync(applications, { recursive: true })
  const installed = join(applications, name + '.app')
  const executable = join(installed, 'Contents/MacOS', name)
  const label = product.identifier + '.ShipIt'
  const installerLog = join(homedir(), 'Library/Caches', label, 'ShipIt_stderr.log')
  const installer = () => existsSync(installerLog) ? readFileSync(installerLog, 'utf8') : ''
  const build = sha.slice(0, 10)
  const feed = await createFeed()
  try {
    assert.equal(realpathSync(applications), applications)
    assert.ok(!existsSync(installed) && !existsSync(installerLog) && !jobs(label).length)
    deployment(root, 'claude')
    mkdirSync(join(root, 'profile'))
    const home = join(root, 'home')
    mkdirSync(home)
    writeFileSync(join(home, '.zshenv'), 'unsetopt GLOBAL_RCS\n')
    writeFileSync(join(home, '.zshrc'), 'unset HISTFILE\n')
    const conversation = standIn(root, home, answer)
    const { initial, assets, fingerprint, seals } = await prepare({ work, root, product, url: feed.url, installed, build })
    feed.offer(initial)
    assertVersion(installed, from, build, seals[from])

    step('launch-old')
    execFileSync('/usr/bin/open', ['-g', '-n', installed], { stdio: 'ignore', timeout: 30_000 })
    const old = await connect(work, root)
    const [first] = events(root)
    assert.equal(first.version, from)
    assert.equal(first.executable, executable)
    const oldWindow = identity(first.pid)

    step('terminal')
    const terminal = await startTerminal(old.page, root)
    const shell = identity(terminal.pid)

    step('answer')
    const cli = await conversation.start(old.page)
    const before = await background(root)

    step('reject-damaged-download')
    const confirm = await download(old.page, feed, assets, proof, async () => {
      assertVersion(installed, from, build, seals[from])
      assert.deepEqual(events(root), [first])
      assert.deepEqual(jobs(label), [])
      assert.deepEqual(await background(root), before)
      assert.ok(alive(oldWindow) && alive(shell))
      conversation.unfinished()
      step('retry-download')
    })
    assert.equal(events(root).length, 1)
    assert.deepEqual(jobs(label), [])
    const said = conversation.unfinished()

    step('native-registration')
    // The renderer can close before Playwright receives its click acknowledgement.
    await confirm.click().catch(() => { assert.ok(old.page.isClosed() || !old.browser.isConnected()) })
    await until(() => {
      assert.ok(!events(root).some(row => row.event === 'native-error'))
      return jobs(label).length
    }, 240_000)

    step('automatic-exit')
    await until(() => !alive(oldWindow) && !old.browser.isConnected(), 60_000)

    step('install-and-relaunch')
    await until(() => events(root).some(row => row.event === 'started' && row.version === to), 420_000)
    const next = await connect(work, root, old.endpoint)
    assertRelaunch(events(root), executable)
    await until(() => installerSteps(installer()).includes('launched'), 10_000)
    assertInstaller(installer(), installed)
    assertVersion(installed, to, build, seals[to])
    verifyApp(installed, product, fingerprint)

    step('old-guard-exit')
    const after = await handedOver(root, before)

    step('original-terminal')
    await checkTerminal(next.page, root, terminal)
    assert.ok(alive(shell))

    step('original-answer')
    await conversation.finish(next.page, said)

    step('follow-up')
    await until(() => !alive(before.service) && !alive(cli))
    const ready = await background(root)
    assert.notEqual(ready.service.pid, before.service.pid)
    assert.deepEqual(ready.guard, after.guard)
    assert.deepEqual(ready.backend, after.backend)
    const follow = await conversation.follow(next.page)
    assert.deepEqual(await background(root), ready)

    step('new-version-and-cleanup')
    const newWindow = identity(events(root)[3].pid)
    await finish(next.page, proof)
    await stopped(root, installed, [newWindow, shell, cli, follow, ready.service, ...Object.values(before), ...Object.values(after)])
    assert.ok(!next.browser.isConnected())
    assert.deepEqual(events(root).slice(4).map(row => [row.event, row.version]), [['leaving', to]])
    assert.equal(feed.counts.rejected, 0)
    assert.equal(feed.counts.downloads, 2)
    for (const service of jobs(label)) execFileSync('/bin/launchctl', ['bootout', service], { stdio: 'ignore' })
    await until(() => !jobs(label).length, 10_000)
    rmSync(installed, { recursive: true })
    rmSync(root, { recursive: true })
    record(phase, 'passed', installerSteps(installer()))
  } catch (error) {
    // Never dump an exception, browser contents, paths or a launch token to the job or artifact.
    record(phase, 'failed', [...failedAt(error), ...installerSteps(installer())])
    process.exitCode = 1
  } finally {
    feed.close()
  }
}

// The disposable runner reclaims any still-running jobs after a failed check.
drill().then(() => process.exit(process.exitCode ?? 0), (error) => {
  console.error('Update drill setup failed', ...failedAt(error))
  process.exit(1)
})
