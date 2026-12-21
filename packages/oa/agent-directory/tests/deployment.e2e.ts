/** The deployment's agents on the real Host, with the released private daemon and stand-ins for the `claude` and `codex` commands. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'vitest'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { isolatedEnvironment, startCanvasWeb } from '../../shell/tests/composition/isolation.ts'

const startMs = 90_000
const stopMs = 15_000

/** @param pid A process.
 * @returns Whether it is still there.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('the Host lists its configured agents, and starts the private daemon for the one that needs it', { timeout: 2 * startMs }, async () => {
  const sandbox = isolatedEnvironment()
  const bin = join(sandbox.home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
case "$1" in --version) echo "2.1.353 (Claude Code)"; exit 0;; auth) echo '{"loggedIn": false}'; exit 0;; esac
exit 1
`, { mode: 0o700 })
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec "${process.execPath}" "${join(import.meta.dirname, 'support/codex-stand-in.mjs')}" "$@"\n`, { mode: 0o700 })
  sandbox.env.PATH = [bin, sandbox.env.PATH].join(delimiter)
  const output = join(sandbox.home, 'agents.jsonl')
  const probe = join(sandbox.home, 'probe.yml')
  const name = join(import.meta.dirname, 'support/catalog-probe.mjs')
  writeFileSync(probe, JSON.stringify([{ insert: [{ id: 'fixture-catalog-probe', name, config: { output } }] }]))
  const web = await startCanvasWeb(sandbox, { probe })
  let pid = 0
  try {
    const deadline = performance.now() + startMs
    while (!existsSync(output) && performance.now() < deadline) await delay(250)
    const agents = JSON.parse(readFileSync(output, 'utf8').split('\n')[0]!) as AgentEntry[]
    assert.deepEqual(agents.map(({ id, label, availability, login, embedded }) => [id, label, availability, login, embedded]), [
      ['builtin:deepseek', 'DeepSeek', 'ready', 'not-applicable', true],
      ['claude-code', 'Claude', 'ready', 'required', undefined],
      ['codex', 'Codex', 'ready', 'unknown', undefined],
    ])
    assert.ok(sandbox.env.OA_DATA_ROOT)
    pid = (JSON.parse(readFileSync(join(sandbox.env.OA_DATA_ROOT, 'paseo/paseo.pid'), 'utf8')) as { pid: number }).pid
    assert.equal(isRunning(pid), true)
  } finally {
    await web.stop()
  }
  // Discovery just ran, so the daemon is left to a process that stops it when that is safe. The test need not wait.
  process.kill(pid, 'SIGTERM')
  const deadline = performance.now() + stopMs
  while (isRunning(pid) && performance.now() < deadline) await delay(100)
  assert.equal(isRunning(pid), false)
})
