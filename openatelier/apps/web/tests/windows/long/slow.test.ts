/** Paseo's own time limits decide about a slow provider. Nothing of ours ends the request or the connection earlier. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import { startWeb } from '../../../src/server.ts'
import { browser } from '../../browser.ts'
import { configureProvider, discard } from '../../deployment.ts'

const answer = { type: 'text', text: 'done' }
const turns = [
  { prompt: 'late', ackMs: 70_000, steps: [answer] },
  { prompt: 'never', ackMs: 600_000, steps: [answer] },
]

test('a receipt after 70 seconds counts, one that never comes fails as Paseo says, and other conversations go on', { timeout: 200_000 }, async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-slow-'))
  const { file, home } = configureProvider(root)
  writeFileSync(root + '/bin/codex.json', JSON.stringify({ model: 'fixture', family: 'codex', home, turns }), { mode: 0o600 })
  const app = await startWeb(file)
  t.after(async () => {
    await app.close()
    discard(root)
  })
  writeFileSync(home + '/fixture', 'test')
  const { backend, ended, close } = await browser(t)(app.issueLaunchUrl())
  t.after(close)
  const { cwd, id: workspaceId } = (await backend[methods.bootstrap]()).workspace!
  await t.waitFor(async () => {
    const { entries } = await backend[methods.providers]({ cwd })
    assert.equal(entries.find(row => row.provider === 'codex')?.status, 'ready')
  }, { timeout: 15_000 })
  const status = async (agentId: string) => (await backend[methods.get]({ agentId }))!.agent.status
  async function conversation() {
    const { id } = await backend[methods.create]({
      cwd, workspaceId, provider: 'codex', initialPrompt: 'hello', idempotencyKey: crypto.randomUUID(), clientMessageId: crypto.randomUUID(),
    })
    await t.waitFor(async () => assert.equal(await status(id), 'idle'), { timeout: 10_000 })
    return id
  }
  const [late, never, other] = [await conversation(), await conversation(), await conversation()]
  const begin = performance.now()
  const settled: string[] = []
  async function send(agentId: string, text: string) {
    const outcome = await backend[methods.send](agentId, text, { messageId: crypto.randomUUID() }).then(() => 'sent', (error: Error) => error.message)
    settled.push(text)
    return { outcome, seconds: (performance.now() - begin) / 1000 }
  }
  const slow = [send(late, 'late'), send(never, 'never')] as const
  let slowest = 0
  while (settled.length < 2) {
    const start = performance.now()
    await backend[methods.send](other, 'hello again', { messageId: crypto.randomUUID() })
    slowest = Math.max(slowest, performance.now() - start)
    await t.waitFor(async () => assert.equal(await status(other), 'idle'), { timeout: 10_000 })
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
  const [first, second] = await Promise.all(slow)
  t.diagnostic(JSON.stringify({ first, second, slowest: Math.round(slowest) }))
  assert.equal(first.outcome, 'sent')
  assert.ok(first.seconds >= 70)
  assert.notEqual(second.outcome, 'sent')
  assert.ok(second.seconds > first.seconds)
  assert.deepEqual(settled, ['late', 'never'])
  assert.equal(ended.aborted, false)
  await t.waitFor(async () => assert.equal(await status(late), 'idle'), { timeout: 10_000 })
})
