/** Official client, supervisor and daemon with a private local stdio provider. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { capabilities, methods, type Args, type BackendHandlers, type TimelineWatch } from '@openatelier/contracts-backend'
import { openCanvas } from '@openatelier/backend-core-layout'
import { openDataRoot, readHostId, readConfiguration } from '@openatelier/backend-core-configuration'
import { localWorker } from '@openatelier/backend-core-guard'
import { createPaseoRuntime, lockBackend, type ProcessHost } from '@openatelier/paseo-service-runtime'
import { privatePath, unavailable } from './commands.ts'
import { bind } from '../src/bridge.ts'
import { fixture, instrument, layoutBackend, localHost, observe, received, setup, tail, type Served } from './local.ts'
import { startPaseoBridge, type LocalConfiguration } from '../src/index.ts'

test('the private service receives one first prompt across retries, reconnects and cancellation', { timeout: 60_000 }, async (t) => {
  const options = fixture(t)
  const { config } = readConfiguration(options)
  const runtime = createPaseoRuntime({
    ...config, host: localHost(config.dataRoot),
  })
  const bridge = instrument(config, runtime)
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    const input = await setup(t, backend)
    const { agentId } = input
    const state = await backend[methods.bootstrap]()
    assert.deepEqual(state, { instanceId: (await bridge.connection()).serverId, status: 'oa:ready',
      workspace: { id: input.workspaceId, cwd: options.workspacePath } })
    const catalog = await backend[methods.providers]({ cwd: options.workspacePath })
    const native = catalog.entries.find(row => row.provider === 'codex')
    assert.equal(native?.status, 'ready')
    assert.equal(native?.enabled, true)
    assert.equal(native?.models?.[0]?.id, 'fixture')
    assert.equal(await backend[methods.get]({ agentId }), null)
    const canvas = backend[methods.readLayout]()
    const { records } = canvas.getSnapshot()
    const canvasId = records.find(row => row.type === 'canvas')!.id
    assert.deepEqual((await backend[methods.history]()).entries, [])
    const rename = { pageId: 'page', sequence: 1, baseRevision: 0, edits: [{ id: canvasId, set: { name: agentId } }] }
    await Promise.all([backend[methods.editLayout](rename), backend[methods.editLayout](rename)])
    const stored = canvas.getSnapshot()
    assert.equal(stored.revision, 1)
    const client = (await bridge.connection()).client
    const create = t.mock.method(client, 'createAgent')
    const agents = await Promise.all([backend[methods.create](input), backend[methods.create](input)])
    assert.ok(create.mock.callCount() > 0)
    for (const { arguments: [request] } of create.mock.calls) {
      assert.equal(request.initialPrompt, input.initialPrompt)
    }
    assert.deepEqual(agents.map(agent => agent.id), [agentId, agentId])
    await t.waitFor(async () => assert.equal((await backend[methods.get]({ agentId }))?.agent.status, 'idle'))
    const page = await backend[methods.fetch](agentId, tail)
    assert.deepEqual(page.entries.map(entry => entry.item.type), ['user_message', 'assistant_message'])
    // Paseo 0.22.4 trims the initial prompt inside the server before recording and delivering it.
    const first = page.entries[0]?.item
    assert.ok(first?.type === 'user_message')
    assert.equal(first.text, 'dsh:demo 和 oa:demo')
    assert.ok(page.endCursor)
    const stream = backend[methods.watch]([agentId])
    const reader = await observe(stream)
    const original = await bridge.connection()
    await original.client.close()
    await assert.rejects(reader.next(), reason => reason === original.ended.reason)
    assert.deepEqual(await backend[methods.bootstrap](), state)
    assert.equal((await backend[methods.get]({ agentId }))?.agent.id, agentId)
    assert.equal((await backend[methods.create](input)).id, agentId)
    await assert.rejects(backend[methods.create]({ ...input, initialPrompt: 'changed' }), { message: 'agent_request_key_conflict' })
    await assert.rejects(backend[methods.create]({ ...input, idempotencyKey: randomUUID() }), { message: 'agent_id_conflict' })
    await assert.rejects(backend[methods.create]({ ...input, workspaceId: randomUUID() }), { message: 'agent_request_key_conflict' })
    const cursor = page.endCursor
    const next = backend[methods.watch]([agentId], { cursors: { [agentId]: cursor } })
    const updates = await observe(next)
    const disposable = backend[methods.watch]([agentId])
    await observe(disposable)
    await backend[methods.send](agentId, 'hold', { messageId: randomUUID() })
    await t.waitFor(() => assert.equal(received().filter(row => row.method === 'turn/start').length, 2))
    await Promise.all([disposable.release(), disposable.release()])
    assert.equal(received().some(row => row.method === 'turn/interrupt'), false)
    await backend[methods.cancel](agentId)
    for (;;) {
      const update = await updates.next()
      assert.equal(update.done, false)
      const item = update.value
      if (item.kind === 'update' && item.value.type === 'agent_stream' &&
          item.value.payload.event.type === 'turn_canceled') break
    }
    const newer = await backend[methods.fetch](agentId, { ...tail, direction: 'after', cursor })
    assert.equal(newer.entries.filter(entry => entry.item.type === 'user_message').length, 1)
    const rows = received()
    assert.deepEqual(rows.map(row => row.method), ['thread/start', 'turn/start', 'turn/start', 'turn/interrupt'])
    assert.deepEqual(rows.filter(row => row.input).map(row => row.input[0].text), [first.text, 'hold'])
    assert.ok(rows.every(row => row.isolated))
    assert.deepEqual(rows[0], {
      method: 'thread/start', cwd: options.workspacePath, model: 'fixture',
      isolated: true,
    })
    assert.equal((await (await bridge.connection()).client.fetchAgents()).entries.length, 1)
    await Promise.all([bridge.close(), bridge.close()])
    assert.ok((await updates.next()).done)
    await assert.rejects(backend[methods.bootstrap](), { code: 'oa:error.offline' })
    const restarted = await startPaseoBridge(options)
    try {
      const restored: Served = { ...restarted.backend(new AbortController().signal), ...layoutBackend(restarted.dataRoot) }
      const boot = await restored[methods.bootstrap]()
      assert.equal(boot.instanceId, state.instanceId)
      assert.deepEqual(boot.workspace, state.workspace)
      const closed = (await restored[methods.get]({ agentId }))?.agent
      assert.equal(closed?.id, agentId)
      assert.equal(closed.status, 'closed')
      assert.ok(closed.persistence?.sessionId)
      assert.deepEqual(restored[methods.readLayout]().getSnapshot(), stored)
      const directory = await restored[methods.history]()
      assert.deepEqual(directory.entries.map(item => item.agent.id), [agentId])
      assert.equal(directory.entries[0]?.agent.provider, input.provider)
      const history = await restored[methods.fetch](agentId, tail)
      assert.equal(history.entries.filter(entry => entry.item.type === 'user_message').length, 2)
      assert.equal(received().filter(row => row.method === 'turn/start').length, 2)
      await restored[methods.send](agentId, 'resume after restart', { messageId: randomUUID() })
      await t.waitFor(async () => assert.equal((await restored[methods.get]({ agentId }))?.agent.status, 'idle'))
      const transcript = await restored[methods.fetch](agentId, tail)
      assert.equal(transcript.entries.filter(entry => entry.item.type === 'user_message').length, 3)
      const deliveries = received()
      assert.equal(deliveries.filter(row => row.method === 'thread/start').length, 1)
      assert.deepEqual(deliveries.filter(row => row.method === 'turn/start').map(row => row.input[0].text),
        [first.text, 'hold', 'resume after restart'])
      const resumed = readFileSync(join(process.env.OA_DATA_ROOT!, 'home', 'resume'), 'utf8').trim().split('\n')
      assert.equal(resumed.at(-1), closed.persistence.sessionId)
    } finally {
      await restarted.close()
    }
  } finally {
    await bridge.close()
  }
})

test('the local command approval reaches only its pending provider request', { timeout: 90_000 }, async (t) => {
  const options = fixture(t)
  const bridge = await startPaseoBridge(options)
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    const input = await setup(t, backend)
    const { agentId } = input
    await backend[methods.create]({ ...input, initialPrompt: 'ask' })
    const get = async () => (await backend[methods.get]({ agentId }))?.agent
    const missing = (id: string) => ({ name: 'DaemonRpcError', code: 'handler_error',
      message: `Request failed: No pending Codex app-server permission request with id '${id}' ` +
        'requestType=agent_permission_response code=handler_error' })
    for (const behavior of ['allow', 'deny'] as const) {
      if (behavior === 'deny') await backend[methods.send](agentId, 'ask', { messageId: randomUUID() })
      await t.waitFor(async () => assert.equal((await get())?.pendingPermissions.length, 1))
      const permission = (await get())?.pendingPermissions[0]
      assert.ok(permission)
      assert.equal(permission.input?.command, 'echo fixture')
      await assert.rejects(backend[methods.respond](agentId, 'absent', { behavior }), missing('absent'))
      const result = await backend[methods.respond](agentId, permission.id, { behavior })
      assert.equal(result.resolution.behavior, behavior)
      await t.waitFor(async () => assert.equal((await get())?.status, 'idle'))
      await assert.rejects(backend[methods.respond](agentId, permission.id, { behavior }), missing(permission.id))
    }
    assert.deepEqual(received().filter(row => row.method === 'decision').map(row => row.decision),
      ['accept', 'decline'])
  } finally {
    await bridge.close()
  }
})

test('without the default folder and the providers existing conversations still answer, stop, page and stream after a restart', { timeout: 60_000 }, async (t) => {
  const options = fixture(t)
  const { config } = readConfiguration(options)
  const host = localHost(config.dataRoot)
  const elsewhere = join(config.dataRoot, '../elsewhere')
  const parked = options.workspacePath + '.parked'
  mkdirSync(elsewhere)
  function open() {
    const runtime = createPaseoRuntime({ ...config, host })
    const bridge = instrument(config, runtime)
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    return { runtime, bridge, backend }
  }
  const first = open()
  const input = await setup(t, first.backend)
  const { agentId } = input
  const { client } = await first.runtime.connect()
  const created = await client.createWorkspace({ source: { kind: 'directory', path: elsewhere } })
  assert.ok(created.workspace)
  await first.backend[methods.create]({ ...input, cwd: elsewhere, workspaceId: created.workspace.id })
  await first.bridge.close()

  renameSync(options.workspacePath, parked)
  const { bridge, backend } = open()
  try {
    const status = async () => (await backend[methods.get]({ agentId }))?.agent.status
    const { instanceId, ...rest } = await backend[methods.bootstrap]()
    assert.ok(instanceId)
    assert.deepEqual(rest, { status: 'oa:ready', workspace: null, defaultDirectory: options.workspacePath })
    assert.equal((await backend[methods.get]({ agentId }))?.agent.cwd, realpathSync(elsewhere))
    const providers = t.mock.method((await bridge.connection()).client, 'getProvidersSnapshot', async () => {
      throw new Error('providers are unavailable')
    })
    await assert.rejects(backend[methods.providers](), { message: 'providers are unavailable' })
    const reader = await observe(backend[methods.watch]([agentId]))
    await backend[methods.send](agentId, 'still here', { messageId: randomUUID() })
    await t.waitFor(() => assert.ok(received().some(row => row.input?.[0].text === 'still here')))
    await t.waitFor(async () => assert.equal(await status(), 'idle'))
    assert.equal((await reader.next()).value?.kind, 'update')
    const latest = await backend[methods.fetch](agentId, { ...tail, limit: 1, wholeTurns: false })
    assert.ok(latest.hasOlder && latest.startCursor)
    const older = await backend[methods.fetch](agentId, { direction: 'before', cursor: latest.startCursor, limit: 5, projection: 'projected' })
    assert.ok(older.entries.length && older.entries.every(entry => entry.seqEnd < latest.startCursor!.seq))
    await backend[methods.send](agentId, 'ask', { messageId: randomUUID() })
    const waiting = async () => (await backend[methods.get]({ agentId }))!.agent.pendingPermissions
    await t.waitFor(async () => assert.equal((await waiting()).length, 1))
    await backend[methods.respond](agentId, (await waiting())[0]!.id, { behavior: 'allow' })
    await t.waitFor(async () => assert.deepEqual([await status(), await waiting()], ['idle', []]))
    await backend[methods.send](agentId, 'hold', { messageId: randomUUID() })
    await t.waitFor(async () => assert.equal(await status(), 'running'))
    await backend[methods.cancel](agentId)
    await t.waitFor(async () => assert.equal(await status(), 'idle'))
    assert.equal(providers.mock.callCount(), 1, 'nothing but the question itself asks for the providers')
    // Back in place, for example on a volume that is mounted again. Nothing has to restart.
    renameSync(parked, options.workspacePath)
    assert.deepEqual((await backend[methods.bootstrap]()).workspace, { id: input.workspaceId, cwd: input.cwd })
  } finally { await bridge.close() }
})

test('only conversations still at work are listed before a quit, and a hanging service does not hold it up', { timeout: 45_000 }, async (t) => {
  const { config } = readConfiguration(fixture(t))
  const runtime = createPaseoRuntime({ ...config, host: localHost(config.dataRoot) })
  const bridge = bind(config, runtime)
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    const input = await setup(t, backend)
    assert.deepEqual(await bridge.interrupted(), [])
    await backend[methods.create](input)
    const status = async (agentId: string) => (await backend[methods.get]({ agentId }))?.agent.status
    await t.waitFor(async () => assert.equal(await status(input.agentId), 'idle'))
    assert.deepEqual(await bridge.interrupted(), [])
    // Waiting for the user's approval is still being at work.
    for (const initialPrompt of ['hold', 'ask']) {
      const agentId = randomUUID()
      await backend[methods.create]({ ...input, agentId, initialPrompt, idempotencyKey: randomUUID(), clientMessageId: randomUUID() })
      await t.waitFor(async () => assert.equal(await status(agentId), 'running'))
    }
    const listed = await backend[methods.list]()
    const running = listed.entries.filter(({ agent }) => agent.id !== input.agentId)
    assert.equal(running.length, 2)
    assert.deepEqual((await bridge.interrupted())?.map(({ agent }) => agent.id).sort(), running.map(({ agent }) => agent.id).sort())
    // The turn finished, but its background terminal would still be interrupted by quitting.
    await backend[methods.send](input.agentId, 'background', { messageId: randomUUID() })
    await t.waitFor(async () => {
      const agent = (await backend[methods.get]({ agentId: input.agentId }))?.agent
      assert.equal(agent?.status, 'idle')
      assert.equal(agent.backgroundWork?.count, 1)
      assert.equal(agent.waitingOn, 1)
    })
    const interrupted = await bridge.interrupted()
    assert.deepEqual(interrupted?.map(({ agent }) => agent.id).sort(), listed.entries.map(({ agent }) => agent.id).sort())
    const { pid } = JSON.parse(readFileSync(join(config.dataRoot, 'paseo', 'paseo.pid'), 'utf8'))
    process.kill(pid, 'SIGSTOP')
    const warning = t.mock.method(console, 'warn', () => {})
    try {
      const start = performance.now()
      assert.equal(await bridge.interrupted(), null)
      assert.ok(performance.now() - start < 3000)
      assert.equal(warning.mock.callCount(), 1)
    } finally { process.kill(pid, 'SIGCONT') }
  } finally { await bridge.close() }
})

test('each call uses the current client without querying unrelated workspaces or providers', { timeout: 45_000 }, async (t) => {
  const { config } = readConfiguration(fixture(t))
  const runtime = createPaseoRuntime({ ...config, host: localHost(config.dataRoot) })
  const bridge = instrument(config, runtime)
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    // The last choices have an owner of their own, and tickets are the gateway's.
    const elsewhere: string[] = [methods.readPreferences, methods.editPreferences, methods.grantFile]
    assert.deepEqual(Object.keys(backend).sort(), Object.values(methods).filter(id => !elsewhere.includes(id)).sort())
    // Its configuration carries the credentials of every provider.
    assert.ok(Object.values(capabilities).every(row => !('method' in row) || !/config/i.test(String(row.method))))
    const input = await setup(t, backend)
    const { agentId } = input
    const connection = await bridge.connection()
    const { client } = connection
    const catalog = await client.getProvidersSnapshot({ cwd: config.workspacePath })
    const catalogQuery = t.mock.method(client, 'getProvidersSnapshot')
    for (const fields of [
      { status: 'error' as const }, { enabled: false }, { models: [] }, { status: 'loading' as const }, { error: 'private-data' },
    ]) {
      catalogQuery.mock.mockImplementation(async () => ({
        ...catalog, entries: catalog.entries.map(row => ({ ...row, ...fields })),
      }))
      const summary = await backend[methods.bootstrap]()
      assert.deepEqual(summary, { instanceId: connection.serverId, status: 'oa:ready',
        workspace: await connection.workspace() })
      assert.ok(!JSON.stringify(summary).includes('private-data'))
      const raw = await backend[methods.providers]({ cwd: config.workspacePath })
      assert.deepEqual(raw, { ...catalog, entries: catalog.entries.map(row => ({ ...row, ...fields })) })
      assert.equal((await backend[methods.create](input)).id, agentId)
    }
    assert.equal(catalogQuery.mock.callCount(), 5)
    catalogQuery.mock.restore()
    await backend[methods.create](input)
    const result = await backend[methods.get]({ agentId })
    assert.ok(result)
    const directory = await client.fetchAgents()
    const item = directory.entries.find(entry => entry.agent.id === agentId)
    assert.ok(item)
    const foreign = { ...item, agent: { ...item.agent, id: randomUUID(), workspaceId: 'foreign', title: 'private' } }
    const disabled = { ...item, agent: { ...item.agent, id: randomUUID(), provider: 'claude' } }
    const child = (parent: string, serverId: string) => ({
      ...item, agent: { ...item.agent, id: randomUUID(),
        labels: { 'paseo.parent-agent-id': parent, 'paseo.parent-server-id': serverId } },
    })
    const localChild = child(agentId, connection.serverId)
    const remoteChild = child(agentId, randomUUID())
    const outsideChild = child(foreign.agent.id, connection.serverId)
    const next = { ...directory.pageInfo, hasMore: true, nextCursor: 'next' }
    const initial = { requestId: 'first', entries: [localChild, remoteChild, foreign, disabled, outsideChild], pageInfo: next }
    const final = { requestId: 'second', entries: [item], pageInfo: directory.pageInfo }
    const listing = t.mock.method(client, 'fetchAgentHistory')
    listing.mock.mockImplementation(async options => options?.page?.cursor === 'next' ? final : initial)
    const search = { search: 'branch', page: { limit: 200 } }
    const more = { search: 'branch', page: { limit: 200, cursor: 'next' } }
    assert.equal(await backend[methods.history](search), initial)
    assert.equal(listing.mock.callCount(), 1)
    assert.equal(await backend[methods.history](more), final)
    assert.deepEqual(listing.mock.calls.map(call => call.arguments), [[search], [more]])
    listing.mock.mockImplementation(async () => initial)
    assert.equal(await backend[methods.history](more), initial)
    assert.equal(listing.mock.callCount(), 3)
    const connecting = t.mock.method(runtime, 'connect')
    const native = await connection.workspace()
    const moved = { ...native, id: randomUUID() }
    for (const fields of [{ serverId: randomUUID() }, { workspace: async () => moved }]) {
      connecting.mock.mockImplementation(async () => ({ ...connection, ...fields }))
      assert.equal((await backend[methods.get]({ agentId }))?.agent.id, agentId)
      assert.equal(await backend[methods.history](), initial)
      assert.deepEqual(await backend[methods.bootstrap](), {
        status: 'oa:ready', instanceId: fields.serverId ?? connection.serverId,
        workspace: fields.workspace ? moved : native,
      })
      assert.equal(backend[methods.readLayout]().getSnapshot().revision, 0)
    }
    connecting.mock.restore()
    listing.mock.restore()
    const lookup = t.mock.method(client, 'fetchAgent')
    const send = t.mock.method(client, 'sendAgentMessage', async () => ({ deliveryStatus: 'queued' }))
    const cancel = t.mock.method(client, 'cancelAgent', async () => {})
    const respond = t.mock.method(client, 'respondToPermissionAndWait')
    respond.mock.mockImplementation(async (agentId, requestId, resolution) => ({ agentId, requestId, resolution }))
    for (const fields of [
      { id: randomUUID() }, { cwd: config.dataRoot }, { workspaceId: randomUUID() }, { provider: 'claude' },
      { model: 'other' }, { internal: true }, { currentModeId: 'full-access' },
    ]) {
      const original: typeof result = { ...result, agent: { ...result.agent, ...fields } }
      lookup.mock.mockImplementation(async () => original)
      assert.equal(await backend[methods.get]({ agentId }), original)
      const count = lookup.mock.callCount()
      assert.deepEqual(await backend[methods.send](agentId, 'test', { messageId: randomUUID() }), { deliveryStatus: 'queued' })
      assert.equal(await backend[methods.cancel](agentId), undefined)
      assert.equal((await backend[methods.fetch](agentId, tail)).agentId, agentId)
      const stream = backend[methods.watch]([agentId])
      await observe(stream)
      await stream.release()
      assert.deepEqual(await backend[methods.respond](agentId, 'id', { behavior: 'allow' }),
        { agentId, requestId: 'id', resolution: { behavior: 'allow' } })
      assert.equal(lookup.mock.callCount(), count)
    }
    assert.equal(send.mock.callCount(), 7)
    assert.equal(cancel.mock.callCount(), 7)
    lookup.mock.mockImplementation(async () => ({
      ...result, agent: { ...result.agent, pendingPermissions: [
        { id: 'id', kind: 'question', name: 'CodexBash', provider: 'codex', input: { command: 'fixture' } },
      ] },
    }))
    const answer = { behavior: 'allow' as const, updatedInput: { answers: { question: 'answer' } }, selectedActionId: 'accept' }
    assert.deepEqual(await backend[methods.respond](agentId, 'id', answer), { agentId, requestId: 'id', resolution: answer })
    assert.equal(respond.mock.callCount(), 8)
    assert.equal(respond.mock.calls.at(-1)?.arguments[2], answer)
    lookup.mock.mockImplementation(async () => ({
      ...result, agent: { ...result.agent, status: 'closed', persistence: null },
    }))
    assert.deepEqual(await backend[methods.send](agentId, 'no backing session'), { deliveryStatus: 'queued' })
    assert.equal(send.mock.callCount(), 8)
    assert.equal(lookup.mock.callCount(), 7)
    lookup.mock.restore()
    const messageId = randomUUID()
    assert.deepEqual(await backend[methods.send](agentId, '  unchanged  ', { messageId }), { deliveryStatus: 'queued' })
    assert.deepEqual(send.mock.calls.at(-1)?.arguments, [agentId, '  unchanged  ', { messageId }])
    const originalFailure = new Error('private-data')
    send.mock.mockImplementation(async () => {
      await client.close()
      throw originalFailure
    })
    await assert.rejects(backend[methods.send](agentId, 'lost', { messageId: randomUUID() }), reason => reason === originalFailure)
    assert.equal(send.mock.callCount(), 10)
  } finally {
    await bridge.close()
  }
})

test('derived create, recovery and approval bind exact IDs, models and native families', { timeout: 45_000 }, async (t) => {
  const options = fixture(t)
  const { config } = readConfiguration(options)
  const runtime = createPaseoRuntime({ ...config, host: localHost(config.dataRoot) })
  const providers = [
    { id: 'example-left', family: 'claude', model: 'fixture[1m]' },
    { id: 'example-right', family: 'codex', model: 'fixture-x' },
  ] as const
  const bridge = instrument(config, runtime)
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    await backend[methods.bootstrap]()
    const { client, workspace } = await bridge.connection()
    const { id: workspaceId } = await workspace()
    const entries = providers.map(({ id, model }) => ({
      provider: id, status: 'ready' as const, source: 'custom' as const, enabled: true,
      models: [{ id: model, provider: id, label: 'Model', isDefault: true }],
    }))
    const catalog = { entries, generatedAt: '2026-01-01', requestId: 'catalog' }
    const query = t.mock.method(client, 'getProvidersSnapshot', async () => catalog)
    const create = t.mock.method(client, 'createAgent')
    const lookup = t.mock.method(client, 'fetchAgent')
    const send = t.mock.method(client, 'sendAgentMessage', async () => ({}))
    const fetch = t.mock.method(client, 'fetchAgentTimeline')
    const respond = t.mock.method(client, 'respondToPermissionAndWait')
    respond.mock.mockImplementation(async (agentId, requestId, resolution) => ({ agentId, requestId, resolution }))
    for (const selected of providers) {
      const { id, family, model } = selected
      const agentId = randomUUID()
      const input = {
        agentId, workspaceId, provider: id, initialPrompt: 'fixture',
        idempotencyKey: randomUUID(), clientMessageId: randomUUID(),
      }
      const modeId = family === 'claude' ? 'default' : 'auto'
      const pending = {
        id: 'pending', provider: family, kind: 'tool' as const, input: { command: 'echo fixture' },
        name: family === 'claude' ? 'Bash' : 'CodexBash',
      }
      const agent = {
        id: agentId, workspaceId, provider: id, model, cwd: config.workspacePath, status: 'idle' as const,
        currentModeId: modeId, availableModes: [], pendingPermissions: [pending], persistence: null,
        createdAt: '2026-01-01', updatedAt: '2026-01-01', lastUserMessageAt: null, title: null, labels: {},
        capabilities: {
          supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: false,
          supportsMcpServers: false, supportsReasoningStream: false, supportsToolInvocations: false,
        },
      }
      create.mock.mockImplementation(async () => agent)
      const familyInput = { ...input, provider: family }
      assert.equal(await backend[methods.create](familyInput), agent)
      assert.deepEqual(create.mock.calls.at(-1)?.arguments, [familyInput])
      assert.equal(await backend[methods.create](input), agent)
      assert.deepEqual(create.mock.calls.at(-1)?.arguments, [input])
      assert.equal(query.mock.callCount(), 0)
      for (const provider of [id, 'unselected', family === 'claude' ? 'codex' : 'claude']) {
        lookup.mock.mockImplementation(async () => ({
          agent: { ...agent, pendingPermissions: [{ ...pending, provider }] }, project: null,
        }))
        const response = { behavior: 'allow' as const, selectedActionId: 'once' }
        assert.deepEqual(await backend[methods.respond](agentId, pending.id, response),
          { agentId, requestId: pending.id, resolution: response })
        assert.equal(respond.mock.calls.at(-1)?.arguments[2], response)
      }
      lookup.mock.mockImplementation(async () => ({ agent: { ...agent, provider: family }, project: null }))
      assert.equal((await backend[methods.get]({ agentId }))?.agent.provider, family)
      assert.deepEqual(await backend[methods.send](agentId, 'unchanged', { messageId: randomUUID() }), {})
      lookup.mock.mockImplementation(async () => ({ agent, project: null }))
      assert.equal((await backend[methods.get]({ agentId }))?.agent, agent)
      fetch.mock.mockImplementation(async () => ({
        agentId, agent, requestId: 'page', direction: 'tail', projection: 'projected', epoch: 'epoch',
        reset: false, staleCursor: false, gap: false, window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
        startCursor: null, endCursor: null, hasOlder: false, hasNewer: false, error: null,
        entries: [{
          provider: family, item: { type: 'user_message', text: 'different provider' }, timestamp: '2026-01-01',
          seqStart: 1, seqEnd: 1, sourceSeqRanges: [], collapsed: [],
        }],
      }))
      const page = await backend[methods.fetch](agentId, tail)
      assert.equal(page.agent, agent)
      assert.equal(page.entries[0]?.provider, family)
      assert.deepEqual(page.entries[0]?.item, { type: 'user_message', text: 'different provider' })
      await backend[methods.send](agentId, 'follow up', { messageId: randomUUID() })
      await backend[methods.respond](agentId, pending.id, { behavior: 'deny' })
      assert.deepEqual(respond.mock.calls.at(-1)?.arguments, [agentId, pending.id, { behavior: 'deny' }])
    }
    assert.equal(create.mock.callCount(), 4)
    assert.equal(send.mock.callCount(), 4)
    assert.equal(respond.mock.callCount(), 8)
    const changed = { ...catalog, entries: entries.map(item => ({ ...item, source: 'builtin' as const })) }
    query.mock.mockImplementation(async () => changed)
    assert.equal(await backend[methods.providers]({ cwd: config.workspacePath }), changed)
    assert.equal(query.mock.callCount(), 1)
    assert.equal(lookup.mock.callCount(), 4)
    await client.close()
    const connect = t.mock.method(runtime, 'connect')
    assert.equal(await backend[methods.get]({ agentId: randomUUID() }), null)
    assert.equal(connect.mock.callCount(), 1)
  } finally {
    await bridge.close()
  }
})

test('skills, hooks and rules of the user stay as they are through a start, a conversation and a quit', { timeout: 45_000 }, async (t) => {
  const { config } = readConfiguration(fixture(t))
  const home = process.env.HOME!
  const own = {
    '.agents/skills/paseo/SKILL.md': 'edited by the user', '.agents/skills/mine/SKILL.md': 'mine',
    '.claude/skills/paseo/SKILL.md': 'edited too', '.claude/settings.json': '{"hooks":{"Stop":[]}}', '.claude/CLAUDE.md': 'rules',
    '.gemini/config/skills/paseo/SKILL.md': 'edited as well', '.codex/AGENTS.md': 'rules', '.codex/hooks.json': '{}',
  }
  for (const [name, contents] of Object.entries(own)) {
    mkdirSync(join(home, name, '..'), { recursive: true })
    writeFileSync(join(home, name), contents)
  }
  const roots = ['.agents', '.claude', '.gemini', '.codex/AGENTS.md', '.codex/hooks.json']
  const files = () => Object.fromEntries(roots.flatMap((root) => {
    const names = lstatSync(join(home, root)).isFile() ? [root]
      : readdirSync(join(home, root), { recursive: true, encoding: 'utf8' }).map(name => join(root, name))
    return names.map(name => [name, lstatSync(join(home, name))] as const).map(([name, stat]) =>
      [name, stat.isFile() ? [readFileSync(join(home, name), 'utf8'), stat.mtimeMs] : 'folder'])
  }))
  const before = files()
  const bridge = bind(config, createPaseoRuntime({ ...config, host: localHost(config.dataRoot) }))
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    const input = await setup(t, backend)
    await backend[methods.create](input)
    await t.waitFor(async () => assert.equal((await backend[methods.get]({ agentId: input.agentId }))?.agent.status, 'idle'))
  } finally { await bridge.close() }
  assert.deepEqual(files(), before)
})

for (const agent of [true, false]) test('login and provider settings reach only the selected CLI, agent=' + agent, async (t) => {
  const { workspacePath } = fixture(t)
  const home = process.env.HOME!
  const root = realpathSync(join(home, '../..'))
  const bin = join(root, 'bin')
  const providerSource = join(root, 'source.json')
  const codex = join(bin, 'codex')
  const key = randomUUID()
  const token = randomUUID()
  const program = readFileSync(new URL('./provider.mjs', import.meta.url), 'utf8')
  const audit = `
    process.on('fixture:request', packet => {
      if (packet.method !== 'thread/start') return
      const env = process.env
      const account = join(home, 'account')
      note('login', JSON.stringify({
        command: args.includes('--fixture-flag'),
        prompt: JSON.stringify(packet).includes('fixture-append'),
        directory: env.CODEX_HOME === account,
        rules: env.CODEX_HOME === account && readFileSync(join(account, 'AGENTS.md'), 'utf8') === 'fixture-rule',
        skill: env.CODEX_HOME === account && existsSync(join(account, 'skills/sample/SKILL.md')),
        shell: env.LOGIN_SENTINEL === 'from-shell' && env.PASEO_SAMPLE === 'also-from-shell',
        inherited: !!env.PARENT_TOKEN, ordinary: env.ORDINARY === 'preserved',
        clean: !env.CLAUDECODE && !env.CLAUDE_CONFIG_DIR && !Object.keys(env).some(key => key.startsWith('OA_')),
        own: env.PASEO_AGENT_ID, workspace: env.PASEO_WORKSPACE_ID, cwd: env.PASEO_AGENT_CWD, private: env.PASEO_HOME === join(home, '../paseo'),
      }))
    })
  `
  const instrumented = '#!' + process.execPath + '\n' + audit + program
  writeFileSync(codex, instrumented)
  const path = privatePath(bin, { codex: instrumented, claude: unavailable })
  const account = join(home, 'account')
  const skill = join(account, 'skills/sample/SKILL.md')
  mkdirSync(join(account, 'skills/sample'), { recursive: true })
  writeFileSync(skill, 'fixture-skill')
  writeFileSync(join(account, 'AGENTS.md'), 'fixture-rule')
  writeFileSync(join(home, '.zshenv'), [
    'unsetopt GLOBAL_RCS', 'export LOGIN_SENTINEL=from-shell PASEO_SAMPLE=also-from-shell CODEX_HOME=overridden',
    'export PATH="' + path + '"', '',
  ].join('\n'))
  Object.assign(process.env, { PARENT_TOKEN: token, ORDINARY: 'preserved' })
  if (agent) Object.assign(process.env, { PASEO_AGENT_ID: randomUUID(), CLAUDECODE: '1', CLAUDE_CONFIG_DIR: 'foreign' })
  const good = {
    enabled: true, extends: 'codex', label: 'Example', command: [codex, '--fixture-flag'],
    models: [{ id: 'fixture', label: 'Example', isDefault: true }],
    env: { CODEX_HOME: account, OPENAI_API_KEY: key, OPENAI_BASE_URL: 'https://example.invalid' },
  }
  writeFileSync(providerSource, JSON.stringify({ daemon: { appendSystemPrompt: 'fixture-append' }, agents: { providers: {
    named: { enabled: true, extends: 'claude', label: key },
    model: { enabled: true, extends: 'codex', label: 'Model', models: [{ id: 'model-' + key, label: 'Example' }] },
    keyed: { enabled: true, extends: 'claude', label: 'Keyed', options: { [key]: true } },
    good, bad: { ...good, label: 'Bad', options: { nested: [key] }, env: { ...good.env, CODEX_HOME: join(workspacePath, 'bad-account') } },
    older: { ...good, label: 'Older', params: { credential: key } }, off: { ...good, enabled: false, env: { CODEX_HOME: join(workspacePath, 'off-account') } },
  } } }), { mode: 0o600 })
  const bridge = await startPaseoBridge({ workspacePath, providerSource })
  try {
    const backend = bridge.backend(new AbortController().signal)
    const input = await setup(t, { ...backend, ...layoutBackend(bridge.dataRoot) }, 'good')
    const snapshot = await backend[methods.providers]({ cwd: workspacePath })
    assert.ok(![key, token].some(value => JSON.stringify(snapshot).includes(value)))
    assert.ok(!snapshot.entries.some(row => row.provider === 'off'))
    for (const id of ['bad', 'older', 'named', 'model', 'keyed']) {
      const row = snapshot.entries.find(entry => entry.provider === id)
      assert.equal(row?.status, 'unavailable')
      assert.equal(row.description, '这家的名称、说明、模型或选项里带着密钥，请挪到环境变量')
    }
    const created = await backend[methods.create]({ ...input, model: 'fixture' })
    const files = bridge.files(new AbortController().signal)
    for (const name of ['bad-account', 'off-account', 'open']) {
      mkdirSync(join(workspacePath, name))
      writeFileSync(join(workspacePath, name, 'auth.json'), '{}')
      const reading = files.read(created.id, name + '/auth.json')
      if (name === 'open') await reading
      else await assert.rejects(reading, { code: 'oa:error.forbidden' })
    }
    await t.waitFor(() => assert.ok(existsSync(join(home, 'login'))), { timeout: 10_000 })
    const receipt = JSON.parse(readFileSync(join(home, 'login'), 'utf8'))
    assert.deepEqual(receipt, {
      command: true, prompt: true, directory: true, rules: true, skill: true, shell: true,
      inherited: !agent, ordinary: !agent, clean: true, own: created.id, workspace: input.workspaceId, cwd: workspacePath, private: true,
    })
  } finally { await bridge.close() }
  assert.equal(readFileSync(skill, 'utf8'), 'fixture-skill')
  assert.equal(readFileSync(join(account, 'AGENTS.md'), 'utf8'), 'fixture-rule')
  const release = await lockBackend(process.env.OA_DATA_ROOT!)
  release()
})

test('the backend lock precedes service launch, reports its owner and is released only after shutdown', async (t) => {
  const options = fixture(t)
  const root = process.env.OA_DATA_ROOT!
  const home = join(root, 'paseo')
  const release = await lockBackend(root)
  try {
    const { pid, startedAt } = JSON.parse(readFileSync(join(root, 'backend.lock'), 'utf8'))
    assert.equal(pid, process.pid)
    await assert.rejects(startPaseoBridge(options), {
      code: 'oa:error.conflict', message: `${root} 已由进程 ${pid} 占用，启动时间 ${startedAt}`,
    })
    assert.equal(existsSync(home), false)
  } finally { release() }
  const bridge = await startPaseoBridge(options)
  try {
    await bridge.backend(new AbortController().signal)[methods.bootstrap]()
    assert.equal(existsSync(home), true)
    await assert.rejects(startPaseoBridge(options), { code: 'oa:error.conflict' })
  } finally { await Promise.all([bridge.close(), bridge.close()]) }
  const reopened = await lockBackend(root)
  reopened()
})

test('a guarded backend waits for ownership and never creates an alternative home', async (t) => {
  const options = fixture(t)
  const root = process.env.OA_DATA_ROOT!
  const home = join(root, 'paseo')
  const release = await lockBackend(root)
  // Nobody answers there. The bridge has to come up regardless and report the service as unavailable.
  const guard = join(root, 'run/guard/absent.sock')
  try {
    const opening = startPaseoBridge(options, guard)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(existsSync(home), false)
    release()
    const bridge = await opening
    try {
      assert.equal(existsSync(home), false)
      await assert.rejects(startPaseoBridge(options), { code: 'oa:error.conflict' })
    } finally { await bridge.close() }
  } finally { release() }
})

test('loss of a real daemon preserves all nine native failures and ends the open watch without replay', { timeout: 45_000 }, async (t) => {
  const { config } = readConfiguration(fixture(t))
  const runtime = createPaseoRuntime({ ...config, host: localHost(config.dataRoot) })
  const bridge = instrument(config, runtime)
  try {
    const backend: Served = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    const input = await setup(t, backend)
    const { agentId, cwd } = input
    await backend[methods.create](input)
    await t.waitFor(async () => assert.equal((await backend[methods.get](agentId))?.agent.status, 'idle'))
    const { client, serverId, ended } = await bridge.connection()
    const stream = backend[methods.watch]([agentId])
    const reader = await observe(stream)
    const owner = JSON.parse(readFileSync(join(config.dataRoot, 'paseo', 'paseo.pid'), 'utf8'))
    assert.equal(owner.serverId, serverId)
    assert.ok(Number.isSafeInteger(owner.pid) && owner.pid > 1 && owner.pid !== process.pid)
    const create = t.mock.method(client, 'createAgent')
    const calls = [
      [t.mock.method(client, 'fetchAgent'), () => backend[methods.get](agentId)],
      [t.mock.method(client, 'fetchAgents'), () => backend[methods.list]()],
      [t.mock.method(client, 'fetchAgentHistory'), () => backend[methods.history]()],
      [t.mock.method(client, 'getProvidersSnapshot'), () => backend[methods.providers]({ cwd })],
      [t.mock.method(client, 'sendAgentMessage'), () => backend[methods.send](agentId, 'pending', { messageId: randomUUID() })],
      [t.mock.method(client, 'cancelAgent'), () => backend[methods.cancel](agentId)],
      [t.mock.method(client, 'respondToPermissionAndWait'), () => backend[methods.respond](agentId, randomUUID(), { behavior: 'deny' })],
      [t.mock.method(client, 'fetchAgentTimeline'), () => backend[methods.fetch](agentId, tail)],
      [create, () => backend[methods.create]({ ...input, agentId: randomUUID(),
        idempotencyKey: randomUUID(), clientMessageId: randomUUID() })],
    ] as const
    const watchFailure = (async () => {
      while (!(await reader.next()).done) { /* Drain events sent before the process stopped. */ }
      assert.fail('A disconnected watch must not end normally')
    })().catch(error => error)
    let settled = 0
    let results: Promise<PromiseSettledResult<unknown>[]>
    // Freeze only the verified child so no response can win the race with termination.
    process.kill(owner.pid, 'SIGSTOP')
    try {
      const pending = calls.map(([, start]) => start().finally(() => { settled++ }))
      results = Promise.allSettled(pending)
      await t.waitFor(() => assert.deepEqual(calls.map(([call]) => call.mock.callCount()), Array(9).fill(1)))
      assert.equal(settled, 0)
    } finally { process.kill(owner.pid, 'SIGKILL') }
    const native = await Promise.allSettled(calls.map(([call]) => call.mock.calls[0]!.result))
    const surfaced = await results
    for (const [index, original] of native.entries()) {
      const actual = surfaced[index]!
      assert.equal(original.status, 'rejected')
      assert.equal(actual.status, 'rejected')
      assert.equal(actual.reason, original.reason)
      for (const key of ['name', 'code', 'serverId', 'outcome', 'message', 'cause']) {
        assert.equal(actual.reason[key], original.reason[key])
      }
      if (calls[index]![0] === create) {
        assert.equal(actual.reason.name, 'Error')
        assert.equal(actual.reason.message, 'Daemon client closed')
        assert.equal(actual.reason.code, undefined)
        assert.equal(actual.reason.outcome, undefined)
        assert.equal(actual.reason.serverId, undefined)
      } else {
        assert.equal(actual.reason.name, 'DaemonConnectionError')
        assert.equal(actual.reason.code, 'DAEMON_CONNECTION_LOST')
        assert.equal(actual.reason.serverId, serverId)
        assert.equal(actual.reason.outcome, 'unknown')
      }
    }
    const failure = await watchFailure
    assert.equal(failure, ended.reason)
    assert.equal(failure.name, 'DaemonConnectionError')
    assert.equal(failure.code, 'DAEMON_CONNECTION_LOST')
    assert.equal(failure.serverId, serverId)
    const first = native[0]!
    assert.equal(first.status, 'rejected')
    assert.equal(failure.message, first.reason.message)
    assert.deepEqual(calls.map(([call]) => call.mock.callCount()), Array(9).fill(1))
    await stream.release()
  } finally { await bridge.close() }
  // A killed daemon leaves its record to the next launch.
  rmSync(join(config.dataRoot, 'paseo', 'paseo.pid'))
})
