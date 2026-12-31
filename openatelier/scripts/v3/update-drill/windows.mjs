/** Observe the installed desktop through WindowServer without requesting screen recording or accessibility access. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { until } from './proof.mjs'

export function mainWindow(sample, pid) {
  const large = sample.windows.filter(w => !w.panel && w.layer === 0 && w.width >= 600 && w.height >= 400)
  assert.ok(large.length <= 1)
  if (large[0]?.pid === pid) return large[0]
}

/** Start before launch. Keep sampling even while the driver waits synchronously for macOS tools. */
export function monitor(root, executable) {
  const file = join(root, 'windows.jsonl')
  const binary = join(process.env.RUNNER_TEMP, 'windows')
  const fd = openSync(file, 'wx', 0o600)
  const child = spawn(binary, [executable], { stdio: ['ignore', fd, 'ignore'], env: { HOME: process.env.HOME } })
  closeSync(fd)
  const closed = once(child, 'close')
  function samples() {
    assert.equal(child.exitCode, null)
    assert.equal(child.signalCode, null)
    return readFileSync(file, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line))
  }
  function latest() {
    const sample = samples().at(-1)
    if (sample && Date.now() - sample.at < 2000) return sample
  }
  return {
    samples,
    async visible(pid) {
      return until(() => {
        const sample = latest()
        return sample && mainWindow(sample, pid)
      }, 15_000)
    },
    async reactivate(window, installed, record) {
      const start = Date.now()
      const previous = mainWindow(latest(), window.pid)
      assert.ok(previous?.id === window.id && previous.front)
      try {
        execFileSync(binary, [executable, String(window.pid)], { stdio: 'ignore', timeout: 10_000 })
      } catch (error) {
        const reason = { 2: 'wrong-process', 4: 'lost-foreground', 5: 'no-post-access', 6: 'key-unavailable' }
        record('command-hide', 'failed', [reason[error.status] ?? 'system-error'])
        throw error
      }
      record('command-hide', 'passed')
      await until(() => {
        const sample = latest()
        return sample && sample.at > start && !mainWindow(sample, window.pid)
      }, 10_000)
      record('main-window-hidden-on-request', 'passed')
      const requested = Date.now()
      execFileSync('/usr/bin/open', [installed], { stdio: 'ignore', timeout: 10_000 })
      await until(() => {
        const sample = latest()
        const active = sample && mainWindow(sample, window.pid)
        if (active) assert.equal(active.id, window.id)
        return active?.front
      }, 15_000)
      record('same-main-window-foreground', 'passed')
      return requested
    },
    async stop() {
      child.kill()
      const [code, signal] = await closed
      assert.deepEqual([code, signal], [null, 'SIGTERM'])
    },
  }
}
