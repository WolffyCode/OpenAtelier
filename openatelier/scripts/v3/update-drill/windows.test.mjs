import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { firstRelease, publishedUpdate, upgradePlan } from './versions.mjs'
import { active, earlyOpen, passive, progress, stable, trace } from './observations.mjs'
import { mainWindow } from './windows.mjs'

test('the GUI job cannot run from beta or publish a release', () => {
  const workflow = readFileSync(new URL('../../../../.github/workflows/oa-v3-public-check.yml', import.meta.url), 'utf8')
  assert.match(workflow, /branches: \[oa-verify-beta-window\]/)
  assert.match(workflow, /github\.ref == 'refs\/heads\/oa-verify-beta-window'/)
  assert.match(workflow, /persist-credentials: false/)
  assert.doesNotMatch(workflow, /secrets\b|\.token\b|GH_TOKEN|release\.mjs|id-token|write:|sudo\b|environment:/)
  assert.match(workflow, /runs-on: macos-15/)
  const yaml = createRequire(new URL('../../../../packages/oa/package.json', import.meta.url))('yaml')
  const plan = upgradePlan(firstRelease.version, publishedUpdate.version)
  assert.deepEqual(yaml.parse(workflow).jobs.verify.strategy.matrix.scenario, plan.scenarios)
})

test('only a single large application window owned by the requested PID qualifies', () => {
  const main = { pid: 11, layer: 0, width: 1024, height: 700, panel: false, id: 1 }
  const other = { ...main, pid: 22, id: 2 }
  for (const item of [other, { ...main, layer: 3 }, { ...main, panel: true }, { ...main, width: 100 }]) {
    assert.equal(mainWindow({ windows: [item] }, main.pid), undefined)
  }
  assert.equal(mainWindow({ windows: [main] }, main.pid), main)
  assert.throws(() => mainWindow({ windows: [main, other] }, main.pid))
})

test('only the second upgrade checks a persistent panel, even when the first target is 0.1.6', () => {
  for (const [from, to, panel] of [
    ['0.1.4', '0.1.5', false], ['0.1.4', '0.1.6', false],
    ['0.1.5', '0.1.6', true], ['0.1.6', '0.1.7', true],
  ]) {
    const plan = upgradePlan(from, to)
    assert.equal(plan.hasPanel, panel)
    assert.deepEqual(plan.scenarios, panel ? ['normal', 'cached', 'during', 'retry'] : ['normal'])
    const row = { event: 'page-ready', at: 9000, pid: 101, version: to }
    const proof = trace([row], [], plan)
    assert.deepEqual([proof.from, proof.to, proof.events[0].version], [from, to, to])
    assert.throws(() => trace([{ ...row, version: '0.1.8' }], [], plan))
    assert.throws(() => trace([{ ...row, version: to === '0.1.7' ? '0.1.5' : '0.1.7' }], [], plan))
  }
  for (const pair of [['0.1.4', '0.1.7'], ['0.1.5', '0.1.7'], ['0.1.6', '0.1.5'], ['0.1.6', '0.1.6']]) {
    assert.throws(() => upgradePlan(...pair))
  }
})

const main = { pid: 100, layer: 0, width: 1200, height: 800, id: 55, front: true, panel: false }
const snapshot = { windowId: 8, visible: true, onScreen: true, minimized: false, hidden: false, focused: true }
const target = { pid: main.pid, version: '0.1.6' }
const launch = ['launch-after-update', 'window-created', 'window-show', 'window-focus', 'window-ready', 'page-ready']
  .map((event, index) => ({ event, at: index + 1000, ...target, ...(index ? snapshot : {}) }))
const samples = Array.from({ length: 161 }, (_, i) => ({ at: 1100 + i * 1000, desktops: [main.pid], windows: [main] }))

test('the automatic launch must display one usable, focused window before any request', () => {
  assert.equal(passive(launch, target).windowId, 8)
  for (const event of ['window-hide', 'window-minimize', 'window-closed', 'page-timeout', 'startup-error']) {
    assert.throws(() => passive([...launch, { ...target, event }], target))
  }
  for (const mutation of [{ pid: 99 }, { windowId: 2 }, { visible: false }, { hidden: true }, { minimized: true }, { onScreen: false }]) {
    assert.throws(() => passive(launch.map(r => r.event === 'page-ready' ? { ...r, ...mutation } : r), target))
  }
  for (const row of launch) assert.throws(() => passive(launch.filter(r => r !== row), target))
})

test('a missing, replaced, background or briefly hidden desktop fails even after it recovers', () => {
  assert.equal(stable(samples, main, 1005).durationMs, 160_000)
  assert.throws(() => stable(samples.slice(0, 153), main, 1005))
  assert.throws(() => stable([...samples.slice(0, 3), ...samples.slice(6)], main, 1005))
  for (const windows of [[], [{ ...main, front: false }], [{ ...main, pid: 10 }], [{ ...main, id: 12 }]]) {
    assert.throws(() => stable(samples.map((s, i) => i === 152 ? { ...s, windows } : s), main, 1005))
  }
})

test('an explicit activation needs a new renderer response from the same desktop', () => {
  const state = { ...target, requested: 9000, windowId: 8 }
  const ack = { ...target, ...snapshot, event: 'page-active', at: 9100 }
  active([ack], state)
  for (const mutation of [{ at: 8900 }, { windowId: 12 }, { pid: 101 }, { focused: false }, { hidden: true }]) {
    assert.throws(() => active([{ ...ack, ...mutation }], state))
  }
})

test('the same independent progress panel must appear and retire for this installation', () => {
  const attempt = '12345678-1234-1234-1234-123456789abc'
  const config = { from: '0.1.5', old: 99, pid: 100, attempt }
  const panel = { pid: 40, layer: 3, width: 376, height: 188, panel: true, id: 12, front: false }
  const old = ['install-confirmed', 'saved', 'accepted', 'will-quit'].map((event, at) =>
    ({ event, at, pid: 99, version: config.from, attempt }))
  const start = { event: 'progress-installing', at: 4, pid: panel.pid, version: config.from, attempt }
  const end = { ...start, at: 1010, event: 'progress-finished' }
  const rows = [...old, start, ...launch.map(row => ({ ...row, attempt })), end]
  const before = { at: 1, desktops: [99], windows: [] }
  const seen = [before, { at: 100, desktops: [], windows: [panel] }, { at: 800, desktops: [], windows: [panel] }, ...samples]
  const report = progress(rows, seen, config)
  assert.equal(report.firstAfterExitMs, 0)
  assert.equal(report.stagesAfterExitMs['progress-starting'], null)
  assert.throws(() => progress(rows, seen.map((s, i) => i === 1 ? { ...s, windows: [] } : s), config))
  const delayed = rows.map(r => r.at >= 1000 ? { ...r, at: r.at + 5000 } : r)
  const invisible = Array.from({ length: 5 }, (_, i) => ({ at: i * 1000 + 100, desktops: [], windows: [] }))
  const late = [before, ...invisible, { at: 5900, desktops: [], windows: [panel] }, ...samples.map(s => ({ ...s, at: s.at + 5000 }))]
  assert.throws(() => progress(delayed, late, config))
  assert.throws(() => progress(delayed.map(r => r.event === 'progress-installing' ? { ...r, at: 5800 } : r), late, config))
  const manual = { requested: 70, exited: 200, from: config.from, build: 'a'.repeat(10) }
  const release = { version: config.from, commit: 'a'.repeat(40) }
  earlyOpen(rows, seen, manual, release)
  assert.throws(() => earlyOpen([...rows, { event: 'interrupted' }], seen, manual, release))
  assert.throws(() => earlyOpen(rows, [...seen, { at: 110, windows: [main] }], manual, release))
  assert.throws(() => earlyOpen(rows, seen, { ...manual, exited: 50 }, release))
  assert.throws(() => earlyOpen([...rows, { event: 'native-replacing-observed', at: 50 }], seen, manual, release))
  assert.throws(() => progress(rows, samples, config))
  assert.throws(() => progress(rows.slice(0, -1), seen, config))
  assert.throws(() => progress([...rows, start], seen, config))
  const starting = { ...start, event: 'progress-starting' }
  assert.throws(() => progress([...rows, starting, starting], seen, config))
  assert.throws(() => progress([...rows, { ...start, event: 'progress-dismissed' }], seen, config))
  assert.throws(() => progress(rows, [before, { at: 30, desktops: [], windows: [panel, panel] }, ...seen.slice(1)], config))
  assert.throws(() => progress(rows, [...seen, { at: 200000, windows: [panel] }], config))
  assert.throws(() => progress(rows, seen, { ...config, attempt: attempt.replace('1', '2') }))
  assert.throws(() => progress(rows, seen.map((s, index) => index === 2 ? { ...s, windows: [] } : s), config))
  const proof = JSON.stringify(trace(rows.map(r => ({ ...r, path: '/private/file' })), seen, upgradePlan(config.from, target.version)))
  assert.ok(!proof.includes(attempt) && !proof.includes('/private/'))
})
