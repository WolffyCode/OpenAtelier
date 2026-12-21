/** Optional: the deployment as shipped, on a real Host, answers through the owner's GLM relay and leaves nothing behind. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'vitest'
import { isolatedEnvironment, startCanvasWeb } from '../../shell/tests/composition/isolation.ts'
import { endSandbox } from '../../shell/tests/composition/sandbox-end.ts'
import { relayChoice, relayEntry, useRelay } from './support/glm-relay.ts'

const entry = process.env.OA_REAL_CLAUDE_GLM === '1' ? relayEntry() : undefined
const replyMs = 180_000

/** @param directory A directory.
 * @param secret Text that must not be in it.
 * @returns The files that hold it.
 */
function filesWith(directory: string, secret: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => join(file.parentPath, file.name))
    .filter(file => readFileSync(file).includes(secret))
}

test.skipIf(!entry)('a Session on the relay gets its reply, and neither its key nor its address reaches a file', { timeout: 2 * replyMs }, async () => {
  assert.ok(entry)
  const sandbox = isolatedEnvironment()
  endSandbox(sandbox)
  const relay = useRelay(sandbox, entry)
  const cwd = join(sandbox.home, 'work')
  mkdirSync(cwd)
  const output = join(sandbox.home, 'relay.jsonl')
  const probe = join(sandbox.home, 'probe.yml')
  const name = join(import.meta.dirname, 'support/relay-probe.mjs')
  const config = { output, cwd, choice: relayChoice, prompt: 'Reply with the single word: pong', expected: 'pong' }
  writeFileSync(probe, JSON.stringify([{ insert: [{ id: 'fixture-relay-probe', name, config }] }]))
  try {
    const web = await startCanvasWeb(sandbox, { probe, overlays: [relay.patch] })
    try {
      const deadline = performance.now() + replyMs
      while (!existsSync(output) && performance.now() < deadline) await delay(250)
      const facts = relay.redact(readFileSync(output, 'utf8'))
      assert.match(facts, /"supplier":"ready","sent":"accepted".*pong/u)
    } finally {
      await web.stop()
    }
  } finally {
    await relay.stopDaemon()
  }
  for (const secret of [entry.env.ANTHROPIC_AUTH_TOKEN, entry.env.ANTHROPIC_BASE_URL]) {
    assert.ok(secret)
    assert.deepEqual(filesWith(sandbox.home, secret), [])
  }
})
