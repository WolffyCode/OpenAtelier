/** Two authenticated gateway sockets, one local daemon and a private stdio provider. */
import assert from 'node:assert/strict'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { test, type TestContext } from 'node:test'
import { methods, remoteError } from '@openatelier/contracts-backend'
import { connectBackend } from '@openatelier/frontend-backend-client'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { configureProvider, deployment, discard, isolatedLogin } from './deployment.ts'

async function approvals(t: TestContext, shareLogin: boolean) {
  const root = realpathSync(mkdtempSync('/tmp/oa-windows-'))
  const { file, dataRoot, home } = configureProvider(root)
  const app = await startWeb(file)
  try {
    writeFileSync(home + '/fixture', 'test')
    const connect = browser(t)
    const a = (await connect(app.issueLaunchUrl())).backend
    const b = (shareLogin ? await connectBackend() : await connect(app.issueLaunchUrl())).backend
    const [{ workspace }, second] = await Promise.all([a[methods.bootstrap](), b[methods.bootstrap]()])
    assert.ok(workspace)
    assert.deepEqual(second.workspace, workspace)
    const { cwd } = workspace
    await t.waitFor(async () => {
      const catalog = await a[methods.providers]({ cwd })
      assert.equal(catalog.entries.find(row => row.provider === 'codex')?.status, 'ready')
    }, { timeout: 15_000 })
    const agentId = crypto.randomUUID()
    await a[methods.create]({ agentId, workspaceId: workspace.id, cwd, provider: 'codex', initialPrompt: 'ask',
      idempotencyKey: crypto.randomUUID(), clientMessageId: crypto.randomUUID() })
    const get = async () => (await b[methods.get]({ agentId }))?.agent
    const trace = () => readFileSync(home + '/received', 'utf8').trim().split('\n')
      .map(line => JSON.parse(line))
    const decisions = () => trace().filter(row => row.method === 'decision').map(row => row.decision)
    for (let round = 0; round < 20; round++) {
      if (round) await a[methods.send](agentId, 'ask', { messageId: crypto.randomUUID() })
      await t.waitFor(async () => assert.equal((await get())?.pendingPermissions.length, 1))
      const pending = (await get())?.pendingPermissions[0]
      assert.ok(pending)
      const results = await Promise.allSettled([
        a[methods.respond](agentId, pending.id, { behavior: 'allow' }),
        b[methods.respond](agentId, pending.id, { behavior: 'deny' }),
      ])
      await t.waitFor(async () => assert.equal((await get())?.status, 'idle'))
      const received = decisions()
      assert.equal(received.length, round + 1)
      const accepted = received[round] === 'accept'
      assert.equal(received[round], accepted ? 'accept' : 'decline')
      assert.deepEqual(results.map(row => row.status), accepted ? ['fulfilled', 'rejected'] : ['rejected', 'fulfilled'])
      const winner = results[accepted ? 0 : 1]
      const loser = results[accepted ? 1 : 0]
      assert.ok(winner.status === 'fulfilled' && loser.status === 'rejected')
      assert.equal(winner.value.resolution.behavior, accepted ? 'allow' : 'deny')
      assert.equal(winner.value.requestId, pending.id)
      assert.equal(winner.value.agentId, agentId)
      const error = remoteError(loser.reason)
      const submitting = 'Request failed: A response to this permission request is already being submitted'
      const resolved = `Request failed: No pending Codex app-server permission request with id '${pending.id}'`
      const userMessage = error.userMessage === submitting ? submitting : resolved
      assert.deepEqual(error, {
        name: 'DaemonRpcError', requestId: pending.id, requestType: 'agent_permission_response',
        code: 'handler_error', serverId: second.instanceId, userMessage,
        message: userMessage + ' requestType=agent_permission_response code=handler_error',
      })
    }
    const tab = await connectBackend()
    const sending = tab.backend[methods.send](agentId, 'close while sending', { messageId: crypto.randomUUID() })
    tab.close()
    await assert.rejects(sending, { code: 'oa:error.disconnected', outcome: 'unknown' })
    const deliveries = () => trace().filter(row => row.method === 'turn/start' && row.input[0].text === 'close while sending')
    await t.waitFor(() => assert.equal(deliveries().length, 1))
    await t.waitFor(async () => assert.equal((await get())?.status, 'idle'))
    assert.equal(deliveries().length, 1)
    assert.equal(decisions().length, 20)
  } finally {
    await app.close()
    discard(root)
  }
}

test('two tabs sharing a login receive separate results for simultaneous approvals', { timeout: 60_000 }, t => approvals(t, true))
test('two independent logins receive separate results for simultaneous approvals', { timeout: 60_000 }, t => approvals(t, false))

test('a failed private daemon leaves the same window able to read and save its canvas', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-canvas-'))
  const { file, dataRoot, executablePath } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const first = await startWeb(file)
  const connect = browser(t)
  const ready = await connect(first.issueLaunchUrl())
  try { await ready.backend[methods.bootstrap]() } finally { ready.close(); await first.close() }
  writeFileSync(dataRoot + '/paseo/oa-instance', 'foreign')
  const app = await startWeb(file)
  try {
    const { backend } = await connect(app.issueLaunchUrl())
    await assert.rejects(backend[methods.bootstrap](), { code: 'oa:runtime.identity' })
    const feed = backend[methods.readLayout]()
    const reader = feed[Symbol.asyncIterator]()
    const initial = await reader.next()
    assert.ok(!initial.done)
    const canvas = initial.value.records.find(row => row.type === 'canvas')
    assert.ok(canvas)
    await backend[methods.editLayout]({
      pageId: 'page', sequence: 1, baseRevision: initial.value.revision, edits: [{ id: canvas.id, set: { name: 'canvas' } }],
    })
    await assert.rejects(backend[methods.bootstrap](), { code: 'oa:runtime.identity' })
    const saved = await reader.next()
    assert.ok(!saved.done)
    assert.ok(saved.value.records.some(row => row.type === 'canvas' && row.name === 'canvas'))
    await feed.release()
  } finally {
    await app.close()
    discard(root)
  }
})

test('a conversation in a different folder can be read, watched and continued after restarting with a missing default', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-folder-'))
  const { file, dataRoot, config, home } = configureProvider(root)
  const connect = browser(t)
  let app = await startWeb(file)
  t.after(async () => {
    await app.close()
    discard(root)
  })
  writeFileSync(home + '/fixture', 'test')
  const first = await connect(app.issueLaunchUrl())
  const { workspace } = await first.backend[methods.bootstrap]()
  assert.ok(workspace)
  await t.waitFor(async () => {
    const catalog = await first.backend[methods.providers]({ cwd: workspace.cwd })
    assert.equal(catalog.entries.find(row => row.provider === 'codex')?.status, 'ready')
  }, { timeout: 15_000 })
  const agentId = crypto.randomUUID()
  await first.backend[methods.create]({
    agentId, workspaceId: workspace.id, cwd: workspace.cwd, provider: 'codex', initialPrompt: 'first message',
    idempotencyKey: crypto.randomUUID(), clientMessageId: crypto.randomUUID(),
  })
  await t.waitFor(async () => assert.equal((await first.backend[methods.get]({ agentId }))?.agent.status, 'idle'))
  first.close()
  await app.close()
  writeFileSync(file, JSON.stringify({ ...config, workspacePath: root + '/unmounted/project' }))
  app = await startWeb(file)
  const second = await connect(app.issueLaunchUrl())
  const { backend } = second
  const summary = await backend[methods.bootstrap]()
  assert.equal(summary.status, 'oa:ready')
  assert.equal(summary.workspace, null)
  assert.equal(summary.defaultDirectory, root + '/unmounted/project')
  assert.equal((await backend[methods.get]({ agentId }))?.agent.cwd, workspace.cwd)
  const reader = backend[methods.watch]([agentId])
  try {
    const stream = reader[Symbol.asyncIterator]()
    assert.equal((await stream.next()).value?.kind, 'snapshot')
    await backend[methods.send](agentId, 'second message', { messageId: crypto.randomUUID() })
    await t.waitFor(() => {
      const turns = readFileSync(home + '/received', 'utf8').trim().split('\n')
        .map(entry => JSON.parse(entry)).filter(entry => entry.method === 'turn/start')
      assert.deepEqual(turns.map(entry => entry.input[0].text), ['first message', 'second message'])
    })
    assert.equal((await stream.next()).value?.kind, 'update')
  } finally {
    await reader.release()
    second.close()
  }
})

test('a draft cannot send its initial message through a missing, inaccessible or redirected default folder', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-late-folder-'))
  const { file, dataRoot, config, home } = configureProvider(root)
  const app = await startWeb(file)
  t.after(async () => {
    await app.close()
    discard(root)
  })
  writeFileSync(home + '/fixture', 'test')
  const { backend } = await browser(t)(app.issueLaunchUrl())
  const { workspace } = await backend[methods.bootstrap]()
  assert.ok(workspace)
  const request = {
    agentId: crypto.randomUUID(), provider: 'codex', initialPrompt: 'first message',
    workspaceId: workspace.id, cwd: workspace.cwd, clientMessageId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(),
  }
  const submit = () => backend[methods.create](request)
  const folder = config.workspacePath
  const unavailable = { code: 'oa:error.workspace-changed', defaultDirectory: folder }
  const trace = home + '/received'
  const original = folder + '-parked'
  renameSync(folder, original)
  await assert.rejects(submit(), unavailable)
  const other = root + '/other'
  mkdirSync(other)
  for (const target of [other, root + '/absent']) {
    symlinkSync(target, folder)
    await assert.rejects(submit(), unavailable)
    unlinkSync(folder)
  }
  renameSync(original, folder)
  chmodSync(folder, 0)
  try { await assert.rejects(submit(), unavailable) } finally { chmodSync(folder, 0o700) }
  assert.equal(existsSync(trace), false)
  assert.deepEqual((await backend[methods.bootstrap]()).workspace, workspace)
  await t.waitFor(async () => {
    const catalog = await backend[methods.providers]({ cwd: workspace.cwd })
    assert.equal(catalog.entries.find(row => row.provider === 'codex')?.status, 'ready')
  }, { timeout: 15_000 })
  assert.equal(existsSync(trace), false)
  await submit()
  await t.waitFor(async () => assert.equal((await backend[methods.get]({ agentId: request.agentId }))?.agent.status, 'idle'))
  const received = readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(received.filter(row => row.method === 'turn/start').map(row => row.input[0].text), ['first message'])
})
