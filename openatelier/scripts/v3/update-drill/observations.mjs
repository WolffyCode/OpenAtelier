import assert from 'node:assert/strict'
import { mainWindow } from './windows.mjs'

function single(rows, event) {
  const matches = rows.filter(row => row.event === event)
  assert.equal(matches.length, 1, event)
  return matches[0]
}

function displayed(row) {
  assert.equal(row.visible, true)
  assert.equal(row.onScreen, true)
  assert.equal(row.hidden, false)
  assert.equal(row.minimized, false)
}

/** Verify the journal before any driver action could have brought the window back. */
export function passive(rows, { version, pid }) {
  const launch = single(rows, 'launch-after-update')
  assert.equal(launch.pid, pid)
  const desktop = rows.filter(row => row.pid === pid)
  assert.ok(desktop.every(r => r.version === version && r.attempt === launch.attempt))
  assert.ok(!desktop.some(r => /^(window-(hide|minimize|close|closed)|page-timeout|startup-error)$/.test(r.event)))
  const created = single(desktop, 'window-created')
  assert.ok(Number.isSafeInteger(created.windowId) && created.windowId > 0)
  assert.ok(desktop.every(r => r.windowId === undefined || r.windowId === created.windowId))
  assert.ok(desktop.some(r => r.event === 'window-show' && r.windowId === created.windowId))
  assert.ok(desktop.some(r => r.event === 'window-focus' && r.windowId === created.windowId && r.focused))
  const ready = single(desktop, 'window-ready')
  const page = desktop.find(r => r.event === 'page-ready')
  assert.ok(page && launch.at <= created.at && created.at <= ready.at && created.at <= page.at)
  for (const row of [ready, page]) {
    assert.equal(row.windowId, created.windowId)
    displayed(row)
  }
  return { windowId: created.windowId, since: Math.max(page.at, ready.at), attempt: launch.attempt }
}

/** Watch the same on-screen window continuously, longer than 152 seconds from page readiness. */
export function stable(samples, main, since) {
  const observed = samples.filter(sample => sample.at >= since)
  assert.ok(observed.length && observed[0].at - since <= 2000)
  let previous = since
  for (const sample of observed) {
    assert.ok(sample.at >= previous && sample.at - previous <= 2000)
    const window = mainWindow(sample, main.pid)
    assert.equal(window?.id, main.id)
    assert.equal(window.front, true)
    previous = sample.at
  }
  assert.ok(previous - observed[0].at > 152_000)
  return { durationMs: previous - observed[0].at, count: observed.length }
}

/** Verify the real osascript panel occupied the screen across the gap between desktops. */
export function progress(rows, samples, { from, old, pid, attempt }) {
  assert.match(attempt, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
  const exit = ['install-confirmed', 'saved', 'accepted', 'will-quit'].map(event => single(rows, event))
  for (const [index, row] of exit.entries()) {
    assert.equal(row.pid, old)
    assert.equal(row.version, from)
    assert.equal(row.attempt, attempt)
    if (index) assert.ok(row.at >= exit[index - 1].at)
  }
  const start = single(rows, 'progress-installing')
  const end = single(rows, 'progress-finished')
  assert.ok(start.pid !== old && start.pid !== pid)
  const panelRows = rows.filter(r => r.event.startsWith('progress-'))
  assert.ok(panelRows.every(r => ['progress-installing', 'progress-starting', 'progress-finished'].includes(r.event) &&
    r.version === from && r.pid === start.pid && r.attempt === attempt))
  assert.ok(panelRows.filter(r => r.event === 'progress-starting').length <= 1)
  assert.ok(!rows.some(r => r.event === 'install-error'))
  const ready = single(rows.filter(r => r.pid === pid), 'window-ready')
  assert.ok(exit[3].at <= start.at && start.at < ready.at && ready.at <= end.at)
  const prior = samples.filter(s => s.at <= exit[3].at && s.desktops.includes(old)).at(-1)
  assert.ok(prior && exit[3].at - prior.at <= 2000)
  const goneAt = samples.find(s => s.at >= exit[3].at && !s.desktops.includes(old))?.at
  assert.ok(goneAt && goneAt < ready.at)
  let shown, last, previous, gone = false
  for (const sample of samples.filter(s => s.at >= exit[0].at)) {
    if (previous !== undefined) assert.ok(sample.at >= previous && sample.at - previous <= 2000)
    previous = sample.at
    const panels = sample.windows.filter(w => w.panel && w.width >= 360 && w.width < 410 && w.height >= 160 && w.height < 220)
    assert.ok(panels.length <= 1)
    if (sample.at >= start.at && sample.at < ready.at) {
      assert.ok(sample.windows.every(w => !w.panel || w.pid === start.pid))
    }
    if (!panels.length) {
      if (shown) {
        assert.ok(sample.at >= ready.at)
        gone = true
      }
      continue
    }
    assert.ok(!gone)
    const window = panels[0]
    assert.equal(window.pid, start.pid)
    if (!shown) shown = { ...window, at: sample.at }
    assert.equal(window.id, shown.id)
    assert.ok(sample.at <= end.at + 2000)
    last = sample.at
  }
  assert.ok(shown && shown.at < ready.at && last > shown.at)
  assert.ok(shown.at - start.at <= 2000 && ready.at - last <= 2000)
  assert.ok(shown.at - goneAt <= 2000 && shown.at <= (goneAt + ready.at) / 2)
  assert.ok(end.at - ready.at <= 2000)
  assert.ok(gone && samples.at(-1).at > end.at + 2000)
  const stages = {}
  for (const event of ['native-began-observed', 'native-replacing-observed', 'native-installed-observed',
    'native-launched-observed', 'progress-starting']) {
    const matches = rows.filter(r => r.event === event)
    assert.ok(matches.length <= 1)
    const match = matches[0]
    if (match) {
      assert.equal(match.pid, start.pid)
      assert.equal(match.attempt, attempt)
      assert.ok(match.at >= start.at && match.at <= end.at)
    }
    stages[event] = match ? match.at - goneAt : null
  }
  return { pid: start.pid, id: shown.id, goneAt, first: shown.at, last, firstAfterExitMs: shown.at - goneAt,
    readyAfterExitMs: ready.at - goneAt, finishedAfterReadyMs: end.at - ready.at, stagesAfterExitMs: stages }
}

/** An early manual launch must finish before replacement, without an interrupted handoff or an old desktop window. */
export function earlyOpen(rows, samples, { requested, exited, from, build }, release) {
  assert.equal(from, release.version)
  assert.equal(build, release.commit.slice(0, 10))
  const launch = single(rows, 'launch-after-update')
  assert.ok(requested <= exited && exited < launch.at)
  assert.ok(!rows.some(row => row.event === 'interrupted'))
  const replacement = rows.find(row => row.event === 'native-replacing-observed')
  if (replacement) assert.ok(requested <= (replacement.nativeAt ?? replacement.at))
  const during = samples.filter(s => s.at >= requested && s.at < launch.at)
  assert.ok(during.length && during[0].at <= exited)
  for (const sample of during) assert.ok(sample.windows.every(w => w.panel))
}

/** A fresh renderer response must belong to the same window activated by the explicit request. */
export function active(rows, { pid, windowId, attempt, version, requested }) {
  const ack = rows.find(row => row.at >= requested && row.event === 'page-active')
  assert.ok(ack && ack.pid === pid && ack.windowId === windowId && ack.version === version && ack.attempt === attempt)
  displayed(ack)
  assert.equal(ack.focused, true)
}

function sanitized(row, plan) {
  const { at, nativeAt, pid, version, event, windowId, visible, minimized, hidden, focused, onScreen } = row
  assert.ok(Number.isSafeInteger(at) && Number.isSafeInteger(pid))
  if (nativeAt !== undefined) assert.ok(Number.isSafeInteger(nativeAt))
  assert.ok(version === plan.from || version === plan.to)
  assert.match(event, /^[a-z-]{1,48}$/)
  if (windowId !== undefined) assert.ok(Number.isSafeInteger(windowId))
  for (const flag of [visible, minimized, hidden, focused, onScreen]) {
    assert.ok(flag === undefined || typeof flag === 'boolean')
  }
  return { at, nativeAt, pid, version, event, windowId, visible, minimized, hidden, focused, onScreen }
}

/** Publish only product events and geometry. Omit attempts, request contents, paths and window titles. */
export function trace(rows, samples, plan) {
  const panels = new Set(rows.filter(r => r.event === 'progress-installing').map(r => r.pid))
  return {
    from: plan.from, to: plan.to, events: rows.map(row => sanitized(row, plan)),
    samples: samples.map(({ at, desktops, windows }) => ({
      at, desktops,
      windows: windows.filter(w => !w.panel || panels.has(w.pid)).map(({ pid, id, layer, width, height, panel, front }) => (
        { pid, id, layer, width, height, panel, front }
      )),
    })),
  }
}
