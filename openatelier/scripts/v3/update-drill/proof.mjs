import assert from 'node:assert/strict'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { from, to } from './prepare.mjs'

export async function until(read, timeout = 60_000) {
  const end = performance.now() + timeout
  do {
    const result = await read()
    if (result) return result
    await delay(200)
  } while (performance.now() < end)
  throw new Error('Deadline exceeded')
}

/** Only sanitized stage names, their times, the commit and what `details` names enter the public artifact. */
export function recorder(file, commit) {
  const start = performance.now()
  return (stage, result, details = []) => {
    assert.match(stage, /^[a-z-]+$/)
    assert.match(result, /^(started|passed|failed)$/)
    assert.match(commit, /^[0-9a-f]{40}$/)
    for (const detail of details) assert.match(detail, /^[a-z-]+(\.mjs:\d+)?$/)
    const elapsedMs = Math.round(performance.now() - start)
    appendFileSync(file, JSON.stringify({ commit, stage, result, elapsedMs, details }) + '\n', { mode: 0o600 })
    console.log(stage, result, ...details)
  }
}

/** The lines of the drill that led to a failure. Its message may quote a path or a page, so that stays private. */
export function failedAt(error) {
  return Array.from(String(error?.stack).matchAll(/\/update-drill\/([a-z]+\.mjs:\d+)/g), match => match[1])
}

const installerLines = [
  ['began', 'Beginning installation'],
  ['resumed', 'Resuming installation attempt'],
  ['installed', 'Installation completed successfully'],
  ['launched', 'Successfully launched application at '],
  ['install-error', 'Installation error'],
  ['install-cancelled', 'Installation cancelled'],
  ['too-many-attempts', 'Too many attempts to install'],
  ['launch-error', 'Could not launch application at '],
]

/** What the macOS installer of the application says it did, in its own log. */
export function installerSteps(log) {
  return log.split('\n').flatMap(line => installerLines.filter(([, text]) => line.includes(text)).map(([step]) => step))
}

/** The installer opened this application itself, once, after it had put the new version in place. */
export function assertInstaller(log, installed) {
  assert.deepEqual(installerSteps(log), ['began', 'installed', 'launched'])
  const [, target] = /Successfully launched application at (file:\S+)/.exec(log)
  assert.equal(fileURLToPath(target).replace(/\/$/, ''), installed)
}

export function events(root) {
  const file = join(root, 'app.jsonl')
  if (!existsSync(file)) return []
  const rows = readFileSync(file, 'utf8').split('\n')
  rows.pop() // A concurrent append may not have reached its final newline yet.
  return rows.map(row => JSON.parse(row))
}

export function assertRelaunch(rows, executable) {
  assert.deepEqual(rows.map(row => [row.event, row.version]), [
    ['started', from], ['install', from], ['leaving', from], ['started', to],
  ])
  for (const row of rows) {
    assert.equal(row.executable, executable)
    assert.ok(Number.isSafeInteger(row.pid) && row.pid > 1)
  }
  assert.equal(rows[0].pid, rows[1].pid)
  assert.equal(rows[0].pid, rows[2].pid)
  assert.notEqual(rows[0].pid, rows[3].pid)
}

/** The counter runs inside the interactive terminal's shell, not in the test driver. */
export function counter(file) {
  if (!existsSync(file)) return []
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.pop()
  return lines.map(line => line.split(' ').map(Number))
}

export function assertContinuity(before, after) {
  assert.ok(before.length >= 3 && after.length > before.length)
  assert.deepEqual(after.slice(0, before.length), before)
  const pid = before[0][0]
  assert.ok(Number.isSafeInteger(pid) && pid > 1)
  after.forEach((row, index) => assert.deepEqual(row, [pid, index + 1]))
  return pid
}

/** A restored tab and its only follow-up request must all address the original agent. */
export function assertFollow(original, reopened, after, calls) {
  assert.ok(typeof original.agentId === 'string' && original.agentId.trim())
  assert.deepEqual(reopened, original)
  assert.deepEqual(after, original)
  assert.deepEqual(calls, [{ id: 'oa:chat.send', agentId: original.agentId, text: 'continue' }])
}
