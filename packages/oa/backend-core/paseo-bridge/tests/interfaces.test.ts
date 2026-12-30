/** Every method that the first batch of conversations adds, once against the official daemon. Arguments are checked in access.test.ts. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { decode, encode, methods, type AgentsItem, type EventsItem, type PluginStream, type QueueSnapshot, type Source } from '@openatelier/contracts-backend'
import { readConfiguration } from '@openatelier/backend-core-configuration'
import { createPaseoRuntime } from '@openatelier/paseo-service-runtime'
import { fixture, instrument, layoutBackend, localHost, received, setup, tail, type Served } from './local.ts'

/** Collects a stream until it ends. */
function collect<T>(stream: PluginStream<T>) {
  const items: T[] = []
  const done = (async () => { for await (const item of stream) items.push(item) })()
  return { items, async stop() { await stream.release(); await done } }
}

function follow(source: Source<QueueSnapshot | undefined>) {
  const failures: Error[] = []
  const stop = source.subscribe(() => {}, error => failures.push(error))
  const texts = () => source.getSnapshot()?.data?.items.map(item => item.text)
  return { failures, stop, texts, state: () => source.getSnapshot()?.status }
}

/** Notes everything that the backend answers and pushes, to search it afterwards. */
function record(backend: Served) {
  const seen: unknown[] = []
  function note<T>(value: T) { seen.push(value); return value }
  async function* noted(items: AsyncIterable<unknown>) { for await (const item of items) yield note(item) }
  const entries = Object.entries(backend).map(([method, handler]) => [method, (...args: never[]) => {
    const result = (handler as (...args: never[]) => unknown)(...args)
    if (result instanceof Promise) return result.then(note, (error: Error) => { note(error.message); throw error })
    if (typeof result === 'object' && result && Symbol.asyncIterator in result) {
      const stream = result as PluginStream<unknown>
      return { release: () => stream.release(), [Symbol.asyncIterator]: () => noted(stream) }
    }
    const source = result as Source<unknown>
    return { ...source, getSnapshot: () => note(source.getSnapshot()) }
  }])
  return { backend: Object.fromEntries(entries) as Served, seen }
}

test('directories, settings, the queue, archives and files reach the official daemon', { timeout: 60_000 }, async (t) => {
  const provider = 'spare'
  const { config } = readConfiguration(fixture(t))
  const secret = 'synthetic-' + randomUUID()
  const bridge = instrument(config, createPaseoRuntime({
    ...config, host: localHost(config.dataRoot),
    launch: async () => ({ ...await config.launch(), agents: { providers: {
      [provider]: {
        enabled: true, extends: 'codex', label: 'Spare', models: [{ id: 'fixture', label: 'Fixture', isDefault: true }],
        env: { OPENAI_API_KEY: secret, OPENAI_BASE_URL: 'https://spare.invalid' },
      },
    } } }),
  }))
  const owner = new AbortController().signal
  const { backend, seen } = record({ ...bridge.backend(owner), ...layoutBackend(bridge.dataRoot) })
  try {
    const input = await setup(t, backend, provider)
    const { agentId, cwd, workspaceId } = input
    const events = collect<EventsItem>(backend[methods.watchEvents](['providers_snapshot_update']))
    const agents = collect<AgentsItem>(backend[methods.watchAgents]())
    await t.waitFor(() => assert.ok(events.items.length && agents.items.length))
    assert.deepEqual([events.items[0]!.kind, agents.items[0]!.kind], ['snapshot', 'snapshot'])

    await t.test('directories and providers', async (t) => {
      mkdirSync(join(cwd, 'inner'))
      const suggested = await backend[methods.suggestDirectories]({ query: 'inner', cwd, includeDirectories: true, limit: 5 })
      assert.equal(suggested.error, null)
      assert.ok(JSON.stringify(suggested).includes('inner'))
      assert.deepEqual((await backend[methods.workspaces]()).entries.map(entry => entry.id), [workspaceId])
      assert.equal((await backend[methods.providerControls]({ provider, cwd })).error ?? null, null)
      await backend[methods.refreshProviders]({ cwd, providers: [provider] })
      await t.waitFor(() => assert.ok(events.items.some(item => item.kind === 'update' && item.value.type === 'providers_snapshot_update')))
    })

    await t.test('a folder of its own, created with the first message', async (t) => {
      const created = await backend[methods.createWorkspace]({
        source: { kind: 'managed_directory' }, idempotencyKey: randomUUID(), agent: { provider, initialPrompt: 'in a new folder' },
      })
      assert.equal(created.error, null)
      const directory = created.workspace!.workspaceDirectory
      assert.ok(realpathSync(directory).startsWith(realpathSync(config.dataRoot)))
      await t.waitFor(() => assert.ok(received().some(row => row.method === 'thread/start' && realpathSync(row.cwd) === realpathSync(directory))))
      await t.waitFor(() => assert.ok(agents.items.some(item => item.kind === 'update')))
    })

    await backend[methods.create](input)
    const read = async () => (await backend[methods.get]({ agentId }))!.agent
    await t.waitFor(async () => assert.equal((await read()).status, 'idle'))

    await t.test('directories and records of conversations', async (t) => {
      const lines = collect(backend[methods.watch]([agentId]))
      await t.waitFor(() => assert.equal((lines.items[0] as { kind: string }).kind, 'snapshot'))
      await lines.stop()
      assert.ok((await backend[methods.fetch](agentId, tail)).entries.length)
      for (const method of [methods.list, methods.history] as const) {
        assert.ok((await backend[method]()).entries.some(entry => entry.agent.id === agentId))
      }
    })

    await t.test('settings of a running conversation', async () => {
      const { availableModes } = await read()
      const mode = availableModes.at(-1)!.id
      await backend[methods.setMode](agentId, mode, { expectedProvider: provider })
      assert.equal((await read()).currentModeId, mode)
      assert.equal(await backend[methods.setModel](agentId, 'fixture'), undefined)
      assert.equal((await read()).model, 'fixture')
      await backend[methods.setThinking](agentId, 'medium')
      assert.equal((await read()).thinkingOptionId, 'medium')
      await backend[methods.setOptions](agentId, { plan_mode: true })
      await assert.rejects(backend[methods.setModel](agentId, 'fixture', { expectedProvider: 'claude' }))
    })

    await t.test('the queue is watched, taken back from, moved ahead and read again', async (t) => {
      const queue = follow(backend[methods.watchQueue](agentId))
      const turns = () => received().filter(row => row.method === 'turn/start').map(row => row.input[0].text)
      await backend[methods.send](agentId, 'hold', { messageId: randomUUID() })
      await t.waitFor(() => assert.equal(turns().at(-1), 'hold'))
      const [first, second] = [randomUUID(), randomUUID()]
      await backend[methods.send](agentId, 'later', { messageId: first, activeTurnBehavior: 'queue' })
      await backend[methods.send](agentId, 'sooner', { messageId: second, activeTurnBehavior: 'queue' })
      await t.waitFor(() => assert.deepEqual(queue.texts(), ['later', 'sooner']))
      const withdrawn = await backend[methods.withdrawQueued](agentId, first)
      assert.ok(withdrawn.withdrawn)
      assert.equal(withdrawn.item.text, 'later')
      await t.waitFor(() => assert.deepEqual(queue.texts(), ['sooner']))
      assert.equal(await backend[methods.retryQueue](agentId), undefined)
      assert.equal(queue.state(), 'ready')
      assert.equal((await backend[methods.promoteQueued](agentId, second, 'interrupt')).promoted, true)
      await t.waitFor(() => assert.equal(turns().at(-1), 'sooner'))
      await t.waitFor(() => assert.deepEqual(queue.texts(), []))
      assert.ok(!turns().includes('later'))
      queue.stop()
      assert.deepEqual(queue.failures, [])
    })

    await t.test('archiving elsewhere removes a conversation from the directory, and unarchive brings back only that one with its transcript', async (t) => {
      const { client } = await bridge.connection()
      const last = () => agents.items.flatMap(item => item.kind === 'update' && item.value.type === 'agent_update' ? [item.value.payload] : [])
        .findLast(change => (change.kind === 'remove' ? change.agentId : change.agent.id) === agentId)
      const child = await client.createAgent({
        provider, cwd, workspaceId, agentId: randomUUID(), idempotencyKey: randomUUID(),
        labels: { 'paseo.parent-agent-id': agentId },
      })
      const childState = async () => (await backend[methods.get]({ agentId: child.id }))!.agent
      await t.waitFor(async () => assert.equal((await read()).status, 'idle'))
      const original = await read()
      await client.archiveAgent(agentId)
      await t.waitFor(() => assert.equal(last()?.kind, 'remove'))
      const archived = await read()
      assert.ok(archived.archivedAt)
      assert.ok(Date.parse(archived.updatedAt) >= Date.parse(original.updatedAt))
      assert.ok(archived.persistence?.sessionId)
      assert.ok((await childState()).archivedAt)
      const before = (await backend[methods.fetch](agentId, tail)).entries
      assert.ok(before.length)
      const home = join(config.dataRoot, 'home')
      const resume = join(home, 'resume')
      const resumes = () => existsSync(resume) ? readFileSync(resume, 'utf8') : ''
      const previous = resumes()
      const refusal = join(home, 'reject-unarchive')
      writeFileSync(refusal, '')
      await assert.rejects(backend[methods.restore](agentId), /native restore refused/)
      assert.equal((await read()).archivedAt, archived.archivedAt)
      rmSync(refusal)
      assert.equal(await backend[methods.restore](agentId), undefined)
      assert.equal((await read()).archivedAt ?? null, null)
      assert.ok((await childState()).archivedAt)
      assert.deepEqual((await backend[methods.fetch](agentId, tail)).entries, before)
      assert.equal(resumes(), previous)
      await backend[methods.restore](child.id)
      assert.equal((await childState()).archivedAt ?? null, null)
      await t.waitFor(() => assert.equal(last()?.kind, 'upsert'))
    })

    await t.test('a file is stored and read back byte for byte', async () => {
      const files = bridge.files(owner)
      const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i * 7)
      const { file, error } = await files.upload({ fileName: '图 1.png', mimeType: 'image/png', bytes })
      assert.equal(error, null)
      assert.deepEqual([file!.fileName, file!.mimeType, file!.size], ['图 1.png', 'image/png', bytes.length])
      const stored = await files.read(agentId, file!.path)
      assert.deepEqual(new Uint8Array(stored.bytes), bytes)
    })

    await t.test('source code is stored and read back too', async () => {
      const files = bridge.files(owner)
      const bytes = new TextEncoder().encode('export const answer = 42\n')
      const { file, error } = await files.upload({ fileName: 'answer.ts', mimeType: 'application/octet-stream', bytes })
      assert.equal(error, null)
      assert.equal(file!.fileName, 'answer.ts')
      assert.deepEqual(new Uint8Array((await files.read(agentId, file!.path)).bytes), bytes)
    })

    await t.test('only the folder of the conversation and the uploads can be read', async () => {
      const files = bridge.files(owner)
      writeFileSync(join(cwd, 'inner/drawing.png'), 'drawing')
      assert.equal(Buffer.from((await files.read(agentId, 'inner/drawing.png')).bytes).toString(), 'drawing')
      const outside = join(cwd, '../outside.txt')
      writeFileSync(outside, 'outside')
      for (const path of [outside, '../outside.txt', join(config.dataRoot, 'paseo/config.json')]) {
        await assert.rejects(files.read(agentId, path), { code: 'oa:error.forbidden' })
      }
      await assert.rejects(files.read(agentId, 'absent.png'), { code: 'oa:error.not-found' })
      await assert.rejects(files.read(randomUUID(), outside))
    })
    await t.test('pictures of a reply are readable, wherever they were stored', async (t) => {
      const files = bridge.files(owner)
      await backend[methods.send](agentId, 'draw', { messageId: randomUUID() })
      const drawn = async () => {
        const text = JSON.stringify(await backend[methods.fetch](agentId, tail))
        return [...text.matchAll(/!\[Image\]\((file:[^)]+)\)/g)].map(([, address]) => decodeURIComponent(new URL(address!).pathname))
      }
      await t.waitFor(async () => assert.equal((await drawn()).length, 2))
      const [stored, own] = await drawn()
      const root = realpathSync(config.dataRoot)
      assert.equal(realpathSync(dirname(stored!)), join(root, 'paseo/paseo-attachments'))
      assert.ok(realpathSync(own!).startsWith(join(root, 'home/.codex/generated_images/')))
      const outside = mkdtempSync('/tmp/oa-shot-')
      t.after(() => rmSync(outside, { recursive: true }))
      const shot = join(outside, 'shot.png')
      copyFileSync(own!, shot)
      for (const picture of [stored!, own!, shot]) {
        const { kind, bytes } = await files.read(agentId, picture)
        assert.equal(kind, 'image')
        assert.deepEqual(Buffer.from(bytes), readFileSync(own!))
      }
      const auth = join(config.dataRoot, 'home/.codex/auth.json')
      writeFileSync(auth, '{}')
      const link = join(dirname(own!), 'link.png')
      symlinkSync(auth, link)
      for (const path of [auth, link]) await assert.rejects(files.read(agentId, path), { code: 'oa:error.forbidden' })
    })
    await Promise.all([events.stop(), agents.stop()])

    await t.test('no answer and no event contains the key of a provider', async () => {
      const { client } = await bridge.connection()
      assert.ok(JSON.stringify(await client.getDaemonConfig()).includes(secret), 'Paseo has the key')
      const listed = await backend[methods.providers]({ cwd })
      assert.ok(listed.entries.some(entry => entry.provider === provider))
      assert.ok(seen.length > 30)
      assert.ok(!encode(seen).includes(secret))
    })

    await t.test('every answer and event reaches a page as it was', () => {
      for (const item of seen) assert.deepEqual((decode(encode({ item })) as { item: unknown }).item, item)
    })
  } finally { await bridge.close() }
})
