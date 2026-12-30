/** Run with the installed packages/oa workspace as cwd. No GUI or keychain access. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { archiveName, describe, manifest } from '../../../apps/desktop/scripts/assets.mjs'
import { createFeed } from './feed.mjs'
import { from, note, to } from './prepare.mjs'
import { assertContinuity, assertFollow, assertInstaller, assertRelaunch, failedAt, installerSteps, recorder } from './proof.mjs'

const yaml = createRequire(resolve('package.json'))('yaml')
const workflow = readFileSync(new URL('../../../../.github/workflows/oa-v3-update-drill.yml', import.meta.url), 'utf8')
const parsed = yaml.parse(workflow)
const job = parsed.jobs['automatic-update']

test('the drill accepts only a dedicated branch, never a tag, permission to publish or a signing secret', () => {
  assert.deepEqual(parsed.on, { push: { branches: ['oa-v3-update-drill-*'] } })
  assert.deepEqual(parsed.permissions, { contents: 'read' })
  assert.deepEqual(Object.keys(parsed.jobs), ['automatic-update'])
  assert.match(job.if, /github.ref_type == 'branch'/)
  assert.match(job.if, /github.repository == 'WolffyCode\/OpenAtelier'/)
  assert.equal(job.environment, undefined)
  assert.equal(job.permissions, undefined)
  assert.equal(job['runs-on'], 'macos-15')
  assert.doesNotMatch(workflow, /secrets\b|\.token\b|GH_TOKEN|release\.mjs|publish|id-token|write:|sudo\b/)
  assert.equal(job.steps[0].with['persist-credentials'], false)
  for (const step of job.steps) if (step.uses) assert.match(step.uses, /^actions\/(checkout|upload-artifact)@[a-f0-9]{40}$/)
})

test('the public proof contains only fixed log and application screenshot paths, even after failure', () => {
  const upload = job.steps.at(-1)
  assert.equal(upload.if, 'always()')
  assert.equal(upload.with['retention-days'], 7)
  assert.deepEqual(upload.with.path.trim().split('\n'), [
    'session.log', 'events.jsonl', 'offer.png', 'confirmation.png', 'installed.png',
  ].map(name => '${{ runner.temp }}/proof/' + name))
  const record = recorder('unused', 'a'.repeat(40))
  assert.throws(() => record('/private/file', 'failed'))
  assert.throws(() => record('setup', 'example token'))
  assert.throws(() => record('setup', 'failed', ['/private/file']))
})

test('a failure names the lines of the drill, never its message', () => {
  const error = new Error('/private/tmp/root and a token')
  error.stack = 'Error: /private/tmp/root and a token\n    at until (file:///repo/update-drill/proof.mjs:13:9)\n' +
    '    at async drill (file:///repo/update-drill/run.mjs:90:5)\n    at node:internal/process:1:1'
  assert.deepEqual(failedAt(error), ['proof.mjs:13', 'run.mjs:90'])
  assert.deepEqual(failedAt(undefined), [])
})

test('only an installer that finished and then opened this application itself can pass', () => {
  const installed = '/tmp/Applications/drill.app'
  const began = 'ShipIt[1:2] Beginning installation'
  const done = 'ShipIt[1:2] Installation completed successfully'
  const opened = 'ShipIt[3:4] Successfully launched application at file://' + installed + '/'
  const log = lines => lines.join('\n') + '\n'
  assertInstaller(log([began, 'ShipIt[1:2] ShipIt quitting', done, opened]), installed)
  for (const lines of [
    [], [began], [began, done], [began, opened], [done, began, opened], [began, done, opened, opened],
    [began, 'ShipIt[1:2] Installation error: x', done, opened],
    [began, 'ShipIt[1:2] Resuming installation attempt 2', done, opened],
    [began, done, 'ShipIt[3:4] Could not launch application at file://' + installed + '/: x'],
    [began, done, opened.replace('drill.app', 'other.app')],
  ]) assert.throws(() => assertInstaller(log(lines), installed))
  assert.deepEqual(installerSteps('nothing known'), [])
})

test('an exit without a new process or a new process from another location cannot pass', () => {
  const executable = 'application'
  const rows = [['started', from, 2], ['install', from, 2], ['leaving', from, 2], ['started', to, 3]]
    .map(([event, version, pid]) => ({ event, version, pid, executable }))
  assertRelaunch(rows, executable)
  for (const i of [0, 1, 2, 3]) assert.throws(() => assertRelaunch(rows.toSpliced(i, 1), executable))
  for (const wrong of [{ pid: 2 }, { version: from }, { executable: 'unpacked' }]) {
    assert.throws(() => assertRelaunch(rows.with(3, { ...rows[3], ...wrong }), executable))
  }
})

test('a new terminal, a frozen command and a missing counter value cannot pass', () => {
  const before = [[11, 1], [11, 2], [11, 3]]
  assert.equal(assertContinuity(before, [...before, [11, 4]]), 11)
  assert.throws(() => assertContinuity(before, before))
  for (const row of [[21, 4], [11, 5], [11, 2]]) assert.throws(() => assertContinuity(before, [...before, row]))
})

test('the isolated server advances from current to newer using the actual release layout', async t => {
  const root = mkdtempSync(join(tmpdir(), 'oa-feed-'))
  const feed = await createFeed()
  t.after(() => { feed.close(); rmSync(root, { recursive: true }) })
  assert.equal(new URL(feed.url).hostname, '127.0.0.1')
  assert.match(feed.url, /\/refs\/heads\/oa-v3-beta-feed\/$/)
  for (const version of [from, to]) {
    const file = archiveName(version)
    writeFileSync(join(root, file), 'content-' + version)
    const offer = await describe(root, version, '- ' + note, true)
    if (version === to) {
      feed.offer(offer, { corrupt: true })
      assert.equal(await (await fetch(feed.url + manifest)).text(), offer.yaml)
      const damaged = Buffer.from(await (await fetch(feed.url + file)).arrayBuffer())
      assert.equal(damaged.length, offer.size)
      assert.notDeepEqual(damaged, readFileSync(offer.zip))
    }
    feed.offer(offer)
    const response = await fetch(feed.url + manifest + '?noCache=1')
    const item = yaml.parse(await response.text())
    assert.equal(item.version, version)
    assert.equal(item.releaseNotes, '- ' + note)
    assert.equal(item.path, file)
    assert.equal(await (await fetch(feed.url + item.path)).text(), 'content-' + version)
  }
  assert.equal((await fetch(feed.url + manifest, { headers: { cookie: 'test' } })).status, 404)
  assert.equal((await fetch(feed.url + 'missing')).status, 404)
  assert.deepEqual(feed.counts, { checks: 3, downloads: 3, rejected: 2 })
})

test('unchanged tab history cannot mask a follow-up sent to a different agent', () => {
  const original = { id: 'tab', agentId: 'original' }
  const other = { ...original, agentId: 'other' }
  const call = { id: 'oa:chat.send', agentId: original.agentId, text: 'continue' }
  assertFollow(original, original, original, [call])
  assert.throws(() => assertFollow(original, original, original, [{ ...call, agentId: other.agentId }]))
  assert.throws(() => assertFollow(original, other, original, [call]))
  assert.throws(() => assertFollow(original, original, other, [call]))
  for (const calls of [[], [call, call], [{ id: 'oa:chat.create' }, call]]) {
    assert.throws(() => assertFollow(original, original, original, calls))
  }
})
