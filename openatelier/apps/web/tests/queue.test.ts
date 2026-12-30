/** What waits in a conversation, from the official daemon to the client in the page. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { methods, type QueueSnapshot } from '@openatelier/contracts-backend'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { configureProvider, discard } from './deployment.ts'

test('a queue with messages arrives with its lookups, before and after one is taken back', { timeout: 45_000 }, async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-queue-'))
  const { file, home } = configureProvider(root)
  const app = await startWeb(file)
  t.after(async () => {
    await app.close()
    discard(root)
  })
  writeFileSync(home + '/fixture', 'test')
  const { backend, close } = await browser(t)(app.issueLaunchUrl())
  t.after(close)
  const { workspace } = await backend[methods.bootstrap]()
  const { cwd, id: workspaceId } = workspace!
  await t.waitFor(async () => {
    const { entries } = await backend[methods.providers]({ cwd })
    assert.equal(entries.find(row => row.provider === 'codex')?.status, 'ready')
  }, { timeout: 15_000 })
  const agentId = crypto.randomUUID()
  await backend[methods.create]({
    agentId, cwd, workspaceId, provider: 'codex', initialPrompt: 'hold', idempotencyKey: crypto.randomUUID(), clientMessageId: crypto.randomUUID(),
  })
  await t.waitFor(async () => assert.equal((await backend[methods.get]({ agentId }))!.agent.status, 'running'))

  const snapshots: QueueSnapshot[] = []
  const stream = backend[methods.watchQueue](agentId)
  const reading = (async () => { for await (const snapshot of stream) snapshots.push(snapshot) })()
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()]
  await backend[methods.send](agentId, 'one', { messageId: first, activeTurnBehavior: 'queue' })
  await backend[methods.send](agentId, 'two', { messageId: second, activeTurnBehavior: 'queue' })
  async function shows(texts: string[]) {
    await t.waitFor(() => assert.deepEqual(snapshots.at(-1)?.data?.items.map(item => item.text), texts))
    const { items, byId } = snapshots.at(-1)!.data!
    assert.ok(byId instanceof Map)
    assert.equal(byId.size, items.length)
    for (const item of byId.values()) assert.ok(items.includes(item), 'one message is one object')
    return { items, byId }
  }
  const { items, byId } = await shows(['one', 'two'])
  const ids = [...byId.keys()]
  assert.deepEqual(ids.map(id => byId.get(id)!.text).sort(), ['one', 'two'])
  assert.ok(snapshots.at(-1)!.pending instanceof Set)
  await backend[methods.withdrawQueued](agentId, first)
  const left = await shows(['two'])
  assert.deepEqual([left.byId.has(ids[0]!), left.byId.has(ids[1]!)], [byId.get(ids[0]!)!.text === 'two', byId.get(ids[1]!)!.text === 'two'])
  assert.equal(items.length, 2, 'an earlier snapshot stays as it was')
  await stream.release()
  await reading
})
