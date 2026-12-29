/** Official client, supervisor and daemon with a private local stdio provider. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, mkdirSync, openSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { methods, type Args, type Backend, type TimelineWatch } from '@openatelier/contracts-backend'
import { openLayout } from '@openatelier/backend-core-layout'
import { openDataRoot, readConfiguration, prepareHome } from '@openatelier/backend-core-configuration'
import { createPaseoRuntime, lockBackend } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'
import { startPaseoBridge, type LocalConfiguration } from '../src/index.ts'

function fixture(t: TestContext): LocalConfiguration {
  const root = realpathSync(mkdtempSync('/tmp/oa-bridge-'))
  const dataRoot = join(root, 'data')
  process.env.OA_DATA_ROOT = dataRoot
  openDataRoot()
  const home = join(dataRoot, 'home')
  const workspacePath = join(root, 'work')
  const bin = join(root, 'bin')
  for (const dir of [home, workspacePath, bin]) mkdirSync(dir, { mode: 0o700 })
  writeFileSync(join(home, 'fixture'), 'test')
  const source = readFileSync(new URL('./provider.mjs', import.meta.url), 'utf8')
  writeFileSync(join(bin, 'codex'), '#!' + process.execPath + '\n' + source, { mode: 0o700 })
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  t.after(() => {
    const lock = join(dataRoot, 'paseo.lock')
    if (existsSync(lock)) closeSync(openSync(lock, constants.O_RDONLY | 0x20 | constants.O_NONBLOCK))
    assert.equal(existsSync(join(dataRoot, 'paseo/paseo.pid')), false)
    rmSync(root, { recursive: true })
  })
  return {
    workspacePath, executablePath: bin + ':/usr/bin:/bin', providers: [{ id: 'codex', family: 'codex', model: 'fixture' }],
  }
}

async function setup(t: TestContext, backend: Backend) {
  const { workspace } = await backend[methods.bootstrap]()
  assert.ok(workspace)
  await t.waitFor(async () => {
    const catalog = await backend[methods.providers]({ cwd: workspace.cwd })
    assert.equal(catalog.entries.find(row => row.provider === 'codex')?.status, 'ready')
  }, { timeout: 15_000 })
  return {
    cwd: workspace.cwd,
    agentId: randomUUID(), workspaceId: workspace.id, initialPrompt: '  dsh:demo 和 oa:demo  ',
    idempotencyKey: randomUUID(), clientMessageId: randomUUID(), provider: 'codex',
  } satisfies Args<typeof methods.create>[0]
}

function received() {
  const contents = readFileSync(join(process.env.OA_DATA_ROOT!, 'home', 'received'), 'utf8')
  return contents.trim().split('\n').map(line => JSON.parse(line))
}

async function observe(stream: TimelineWatch) {
  const reader = stream[Symbol.asyncIterator]()
  const first = await reader.next()
  assert.equal(first.done, false)
  assert.equal(first.value.kind, 'snapshot')
  return reader
}

const tail = { direction: 'tail', limit: 40, projection: 'projected', wholeTurns: true } as const

test('the private service receives one first prompt across retries, reconnects and cancellation', { timeout: 60_000 }, async (t) => {
  const options = fixture(t)
  const { config } = readConfiguration(options)
  prepareHome(config)
  const runtime = createPaseoRuntime({
    ...config, providers: { codex: { enabled: true } },
  })
  const bridge = bind(config, runtime)
  try {
    const backend: Backend = { ...bridge.backend, ...openLayout(bridge.dataRoot).backend }
    const input = await setup(t, backend)
    const { agentId } = input
    const state = await backend[methods.bootstrap]()
    assert.deepEqual(state, { instanceId: (await runtime.connect()).serverId, status: 'oa:ready',
      workspace: { id: input.workspaceId, cwd: options.workspacePath } })
    const catalog = await backend[methods.providers]({ cwd: options.workspacePath })
    const native = catalog.entries.find(row => row.provider === 'codex')
    assert.equal(native?.status, 'ready')
    assert.equal(native?.enabled, true)
    assert.equal(native?.models?.[0]?.id, 'fixture')
    assert.equal(await backend[methods.get]({ agentId }), null)
    const previous = await backend[methods.loadLayout]()
    assert.equal(previous.layout, null)
    assert.equal(previous.revision, 0)
    assert.deepEqual(Object.keys(previous).sort(), ['layout', 'revision'])
    assert.deepEqual((await backend[methods.history]()).entries, [])
    const inputLayout = { ...previous, layout: JSON.stringify({ active: 'first', agentId }) }
    const edits = await Promise.allSettled([backend[methods.saveLayout](inputLayout), backend[methods.saveLayout](inputLayout)])
    assert.equal(edits.filter(result => result.status === 'fulfilled').length, 1)
    assert.equal(edits.filter(result => result.status === 'rejected' && result.reason.code === 'oa:error.conflict').length, 1)
    const client = (await runtime.connect()).client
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
    const original = await runtime.connect()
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
    assert.equal((await (await runtime.connect()).client.fetchAgents()).entries.length, 1)
    await Promise.all([bridge.close(), bridge.close()])
    assert.ok((await updates.next()).done)
    await assert.rejects(backend[methods.bootstrap](), { code: 'oa:error.offline' })
    const restarted = await startPaseoBridge(options)
    try {
      const restored: Backend = { ...restarted.backend, ...openLayout(restarted.dataRoot).backend }
      const boot = await restored[methods.bootstrap]()
      assert.equal(boot.instanceId, state.instanceId)
      assert.deepEqual(boot.workspace, state.workspace)
      const stored = (await restored[methods.get]({ agentId }))?.agent
      assert.equal(stored?.id, agentId)
      assert.equal(stored.status, 'closed')
      assert.ok(stored.persistence?.sessionId)
      assert.deepEqual(await restored[methods.loadLayout](), { ...inputLayout, revision: 1 })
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
      assert.equal(resumed.at(-1), stored.persistence.sessionId)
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
    const backend: Backend = { ...bridge.backend, ...openLayout(bridge.dataRoot).backend }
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

test('each call uses the current client without querying unrelated workspaces or providers', { timeout: 45_000 }, async (t) => {
  const { config } = readConfiguration(fixture(t))
  prepareHome(config)
  const runtime = createPaseoRuntime({ ...config, providers: { codex: { enabled: true } } })
  const bridge = bind(config, runtime)
  try {
    const backend: Backend = { ...bridge.backend, ...openLayout(bridge.dataRoot).backend }
    assert.deepEqual(Object.keys(backend).sort(), Object.values(methods).sort())
    const input = await setup(t, backend)
    const { agentId } = input
    const connection = await runtime.connect()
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
        workspace: { id: connection.workspaceId, cwd: config.workspacePath } })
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
    for (const fields of [{ serverId: randomUUID() }, { workspaceId: randomUUID() }]) {
      connecting.mock.mockImplementation(async () => ({ ...connection, ...fields }))
      assert.equal((await backend[methods.get]({ agentId }))?.agent.id, agentId)
      assert.equal(await backend[methods.history](), initial)
      assert.deepEqual(await backend[methods.bootstrap](), {
        status: 'oa:ready', instanceId: fields.serverId ?? connection.serverId,
        workspace: { id: fields.workspaceId ?? connection.workspaceId, cwd: config.workspacePath },
      })
      assert.deepEqual(await backend[methods.loadLayout](), { revision: 0, layout: null })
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
  const { config, overrides } = readConfiguration(options)
  prepareHome(config)
  const runtime = createPaseoRuntime({ ...config, providers: overrides })
  const providers = [
    { id: 'example-left', family: 'claude', model: 'fixture[1m]' },
    { id: 'example-right', family: 'codex', model: 'fixture-x' },
  ] as const
  const bridge = bind({ ...config, providers: [...providers] }, runtime)
  try {
    const backend: Backend = { ...bridge.backend, ...openLayout(bridge.dataRoot).backend }
    const { client, workspaceId } = await runtime.connect()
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

test('a derived Codex selection without a verifiable binary fails before runtime startup', async (t) => {
  const options = fixture(t)
  const providerSource = join(process.env.OA_DATA_ROOT!, '..', 'source.json')
  const selected = { id: 'example-right', family: 'codex', model: 'fixture-x' } as const
  writeFileSync(providerSource, JSON.stringify({ agents: { providers: {
    [selected.id]: {
      enabled: true, extends: selected.family, label: 'Example',
      models: [{ id: selected.model, label: 'Example', isDefault: true }],
      env: { OPENAI_API_KEY: 'fixture-sentinel', OPENAI_BASE_URL: 'https://example.invalid' },
    },
  } } }), { mode: 0o600 })
  const settings = { ...options, executablePath: options.workspacePath, providerSource, providers: [selected] }
  await assert.rejects(startPaseoBridge(settings), { code: 'oa:error.unsupported' })
  assert.equal(existsSync(join(process.env.OA_DATA_ROOT!, 'paseo')), false)
  assert.equal(existsSync(join(process.env.OA_DATA_ROOT!, 'home', '.codex')), false)
  const release = await lockBackend(process.env.OA_DATA_ROOT!)
  release()
})

test('the backend lock precedes home preparation, reports its owner and is released only after shutdown', async (t) => {
  const options = fixture(t)
  const root = process.env.OA_DATA_ROOT!
  const home = join(root, 'home')
  rmSync(home, { recursive: true })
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
    assert.equal(existsSync(home), true)
    await assert.rejects(startPaseoBridge(options), { code: 'oa:error.conflict' })
  } finally { await Promise.all([bridge.close(), bridge.close()]) }
  const reopened = await lockBackend(root)
  reopened()
})

test('a resumed backend waits only for ownership before creating the home', async (t) => {
  const options = fixture(t)
  const root = process.env.OA_DATA_ROOT!
  const home = join(root, 'home')
  rmSync(home, { recursive: true })
  const release = await lockBackend(root)
  try {
    const opening = startPaseoBridge(options, 'resume')
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(existsSync(home), false)
    release()
    const bridge = await opening
    try {
      assert.equal(existsSync(home), true)
      await assert.rejects(startPaseoBridge(options, 'fresh'), { code: 'oa:error.conflict' })
    } finally { await bridge.close() }
  } finally { release() }
})

test('loss of a real daemon preserves all nine native failures and ends the open watch without replay', { timeout: 45_000 }, async (t) => {
  const { config } = readConfiguration(fixture(t))
  prepareHome(config)
  const runtime = createPaseoRuntime({ ...config, providers: { codex: { enabled: true } } })
  const bridge = bind(config, runtime)
  try {
    const backend: Backend = { ...bridge.backend, ...openLayout(bridge.dataRoot).backend }
    const input = await setup(t, backend)
    const { agentId, cwd } = input
    await backend[methods.create](input)
    await t.waitFor(async () => assert.equal((await backend[methods.get](agentId))?.agent.status, 'idle'))
    const { client, serverId, ended } = await runtime.connect()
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
})
