/** Run only in the disposable GUI session of the hosted update drill. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { installerCursor, startPanel } from '../src/install-progress.ts'
import { recordEvent } from '../src/update-journal.ts'
import product from '../product.json' with { type: 'json' }

assert.equal(process.platform, 'darwin')
assert.equal(process.env.OA_RUNNER_CLASS, 'github-hosted')
assert.equal(process.env.GITHUB_REPOSITORY, 'WolffyCode/OpenAtelier')
assert.equal(process.env.GITHUB_REF, 'refs/heads/oa-verify-beta-window')
assert.equal(process.env.GITHUB_EVENT_NAME, 'push')
assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')

const home = mkdtempSync(join(process.env.RUNNER_TEMP, 'panel-'))
const profile = join(home, 'profile')
const bundle = join(home, 'Sample.app')
const app = { home, profile, bundle, uid: process.getuid(), version: '0.1.0' }
const cache = join(home, 'Library/Caches', product.identifier + '.ShipIt')
const native = join(cache, 'ShipIt_stderr.log')
const journal = join(profile, 'logs/update.jsonl')
const windows = join(home, 'observe')
const observer = `
import CoreGraphics
import Foundation
let pid = Int(CommandLine.arguments[1])!
let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let found = rows.contains { row in
  guard row[kCGWindowOwnerPID as String] as? Int == pid,
        let bounds = row[kCGWindowBounds as String] as? [String: Any],
        let width = bounds["Width"] as? Double, let height = bounds["Height"] as? Double else { return false }
  return width >= 360 && width < 410 && height >= 160 && height < 220
}
print(found ? "visible" : "absent")
`
const visible = pid => execFileSync(windows, [String(pid)], { encoding: 'utf8' }).trim() === 'visible'
async function waitFor(check) {
  const end = Date.now() + 12000
  while (Date.now() < end) {
    const value = check()
    if (value) return value
    await delay(100)
  }
  throw new Error('Timed out waiting for the progress panel')
}

async function exercise(failure) {
  const attempt = randomUUID()
  const records = () => readFileSync(journal, 'utf8').trim().split('\n').filter(Boolean)
    .map(line => JSON.parse(line)).filter(line => line.attempt === attempt)
  const event = name => waitFor(() => records().find(entry => entry.event === name))
  const line = message => 'ShipIt[123:456] ' + message + '\n'
  writeFileSync(native, line('Beginning installation') + line('Installation error: previous run'))
  const cursor = installerCursor(app)
  assert.ok(cursor)
  startPanel(app, attempt, cursor, Date.now() + 60000)
  try {
    const { pid } = await event('progress-installing')
    await waitFor(() => visible(pid))
    assert.ok(!records().some(e => e.event === 'progress-error'))
    const move = '2026-01-01 01:02:03.456 ' + line('Moving bundle from sample')
    appendFileSync(native, move + line('Beginning installation') + (failure ? '' : move + move) +
      line(failure ? 'Installation cancelled' : 'Installation completed successfully'))
    await event('native-began-observed')
    await event(failure ? 'progress-error' : 'progress-starting')
    assert.ok(visible(pid))
    const moves = records().filter(entry => entry.event === 'native-replacing-observed')
    assert.equal(moves.length, failure ? 0 : 1)
    if (!failure) assert.equal(moves[0].nativeAt, Date.parse('2026-01-01T01:02:03.456'))
    recordEvent(app, randomUUID(), 'window-close')
    await delay(500)
    assert.ok(visible(pid))
    recordEvent(app, attempt, failure ? 'interrupted' : 'window-ready',
      { windowId: 1, visible: true, hidden: false, minimized: false, onScreen: true })
    await event('progress-finished')
    await waitFor(() => !visible(pid))
    console.log(failure ? 'installation-error' : 'installation-success', records().map(e => e.event))
  } finally {
    recordEvent(app, attempt, 'window-close')
  }
}
try {
  mkdirSync(bundle)
  mkdirSync(cache, { recursive: true })
  writeFileSync(join(home, 'observe.swift'), observer)
  execFileSync('/usr/bin/swiftc', [join(home, 'observe.swift'), '-o', windows], { timeout: 120000 })
  await exercise(false)
  await exercise(true)
} finally {
  rmSync(home, { recursive: true, force: true })
}
