/** Observe the stand-in's actual output through stdin/stdout with no desktop or provider. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'

for (const paced of [false, true]) {
  test('the same local CLI sends all 480 pieces ' + (paced ? 'across the resume marker' : 'without pacing'), { timeout: 15000 }, async () => {
    const home = mkdtempSync(join(tmpdir(), 'oa-paced-'))
    const script = join(home, 'fixture.mjs')
    const chunks = Array.from({ length: 480 }, (_, i) => String(i + 1))
    copyFileSync(new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/provider.mjs', import.meta.url), script)
    writeFileSync(script + '.json', JSON.stringify({
      home, family: 'claude', countReceipts: true,
      countPacing: paced ? { pendingMs: 100, resumedMs: 1 } : undefined,
      turns: [{ prompt: 'count', steps: [{ type: 'text', count: true, chunks, ms: 1 }] }],
    }))
    const child = spawn(process.execPath, [script], { env: { HOME: home }, timeout: 12000 })
    const closed = once(child, 'close')
    try {
      const response = createInterface({ input: child.stdout })
      child.stdin.end(JSON.stringify({ type: 'user', message: { content: 'count' } }) + '\n')
      const received = []
      for await (const line of response) {
        const event = JSON.parse(line).event
        if (event?.type !== 'content_block_delta') continue
        received.push(event.delta.text)
        if (received.length === 7 && paced) writeFileSync(join(home, 'accelerate'), '', { flag: 'wx' })
      }
      assert.deepEqual(await closed, [0, null])
      assert.deepEqual(received, chunks)
      assert.deepEqual(readFileSync(join(home, 'sent'), 'utf8').trim().split('\n'), chunks)
      assert.equal(readFileSync(join(home, 'received'), 'utf8').trim(), String(child.pid))
    } finally {
      child.kill()
      await closed
      rmSync(home, { recursive: true, force: true })
    }
  })
}
