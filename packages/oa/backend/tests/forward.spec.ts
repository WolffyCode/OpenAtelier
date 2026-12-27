import { Context } from '@deepseek-ai/cordis'
import type { DaemonClient } from '@getpaseo/client/internal/daemon-client'
import {
  type BackendRow, backendRows, type CallName, createBackendError, errorOf, type HostId, isWatchName, type KernelStatus, MASKED_ENV,
  type PluginId, type WatchItem, type WatchName,
} from '@openatelier/backend-contract'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createHooks } from '../src/hooks/index.ts'
import { createAdapters } from '../src/passthrough/adapters.ts'
import type { RowName } from '../src/passthrough/forward.ts'
import { BackendWire } from '../src/remote.ts'
import { OaBackend } from '../src/service.ts'
import { Windows } from '../src/windows.ts'

const here = 'here' as HostId
const forever = new AbortController().signal
const online: KernelStatus = { state: 'online', version: '1' }

interface Observer {
  snapshot(value: unknown): void
  update(value: unknown): void
  error(error: unknown): void
}

/** The official client as far as one method goes. */
function setup(client: object = {}, isPrivate = false, backlogLimit = 100) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const ended = new AbortController()
  const connect = vi.fn(() => Promise.resolve({ client: client as DaemonClient, ended: ended.signal }))
  const windows = new Windows()
  const tellFailed = vi.fn()
  const hooks = createHooks({ eachMs: 20, togetherMs: 30 })
  const backend = new OaBackend(ctx, {
    hostId: here, windows, hooks, tellFailed, backlogLimit,
    kernel: { connect, restart: () => Promise.resolve(), async* observe() { yield await Promise.resolve(online) } },
    adapters: createAdapters(() => Promise.resolve(isPrivate)),
  })
  return { ctx, ended, connect, windows, tellFailed, hooks, backend, host: backend.host(here), wire: new BackendWire(ctx, backend) }
}

/** A subscription of the official client that the test feeds. */
function source() {
  let observer: Observer | undefined
  const release = vi.fn(() => Promise.resolve())
  return {
    subscription: { subscribe: (given: Observer) => { observer = given }, release }, release,
    get observer() {
      if (observer === undefined) throw new Error('Nobody follows yet')
      return observer
    },
  }
}

async function taken<Item>(items: AsyncIterable<Item>, count: number): Promise<Item[]> {
  const found: Item[] = []
  for await (const item of items) if (found.push(item) === count) break
  return found
}

const rows = Object.entries<BackendRow>(backendRows)
const passed = rows.flatMap(([name, row]) => row.kind === 'pass' ? [[name as RowName, row.method] as const] : [])
const watched = rows.flatMap(([name, row]) => row.kind === 'watch' ? [[name as RowName & WatchName, row.method] as const] : [])

describe('a row that passes a call on', () => {
  it.each(passed)('%s hands on arguments, result and error as they are', async (name, method) => {
    const args = ['one', undefined, null, { deep: [1, { two: undefined }] }]
    const result = { answer: [method] }
    const refusal = Object.assign(new Error(`${method} said no`), { code: 'any', userMessage: 'No', added: { later: true } })
    const call = vi.fn<(...given: unknown[]) => Promise<unknown>>().mockResolvedValueOnce(result).mockRejectedValueOnce(refusal)
    const { backend } = setup({ [method]: call })
    expect(await backend.request(here, name, args, [], forever)).toBe(result)
    expect(call.mock.calls).toEqual([args])
    expect(call.mock.calls[0]?.[3]).toBe(args[3])
    await expect(backend.request(here, name, args, [], forever)).rejects.toBe(refusal)
  })

  it.each(watched)('%s hands on the state, each change and the state after a reconnection', async (name, method) => {
    const feed = source()
    const open = vi.fn(() => feed.subscription)
    const { backend } = setup({ [method]: open })
    const items = backend.open(here, name, ['asked'], forever)
    const reading = taken(items, 3)
    await vi.waitFor(() => feed.observer)
    const [first, change, again] = [{ first: true }, { type: 'change' }, { first: false }]
    feed.observer.snapshot(first)
    feed.observer.update(change)
    feed.observer.snapshot(again)
    const found = await reading
    expect(open).toHaveBeenCalledWith('asked')
    expect(found.map(({ kind }) => kind)).toEqual(['snapshot', 'update', 'snapshot'])
    expect(found.map(({ value }) => value)).toEqual([first, change, again])
    expect(found[1]?.value).toBe(change)
    expect(feed.release).toHaveBeenCalledOnce()
  })
})

describe('a window', () => {
  it('gets every field of an error, also one nobody listed', async () => {
    const agent = { id: 'a' }
    const refusal = Object.assign(new Error('Lost'), { code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown', agent, tomorrow: 1 })
    const { wire } = setup({ sendAgentMessage: () => Promise.reject(refusal) })
    const answer = await wire.call(here, 'chat.send', [{ value: 'a' }, { value: 'hi' }, {}], [], forever)
    if (answer.ok) throw new Error('It was refused')
    expect(errorOf(answer.failure)).toMatchObject({ message: 'Lost', code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown', agent, tomorrow: 1 })
  })

  it('is not told the cause of an error, which names the socket', async () => {
    const cause = Object.assign(new Error('Nothing answers'), { code: 'ENOENT', address: '/data/run/paseo.sock' })
    const { wire, connect, hooks } = setup({ createAgent: () => Promise.resolve({}) })
    hooks.beforeCreate('roles' as PluginId, () => Promise.reject(cause))
    const refused = await wire.call(here, 'chat.create', [{ value: { provider: 'claude', cwd: '/w' } }], [], forever)
    expect(refused).toMatchObject({ ok: false, failure: { code: 'oa/hook-failed', pluginId: 'roles' } })
    expect(refused).not.toHaveProperty('failure.cause')
    const offline = createBackendError({ message: 'The paseo service is not connected', code: 'oa/kernel-offline' })
    connect.mockRejectedValueOnce(Object.assign(offline, { cause }))
    const failure = { message: offline.message, code: 'oa/kernel-offline' }
    expect(await wire.call(here, 'agents.list', [], [], forever)).toEqual({ ok: false, failure })
  })

  it('leaves an argument out without turning it into null', async () => {
    const archiveWorkspace = vi.fn(() => Promise.resolve(undefined))
    const { wire } = setup({ archiveWorkspace })
    const answer = await wire.call(here, 'workspace.archive', [{ value: 'w' }, {}, { value: { force: true } }], [], forever)
    expect(answer).toEqual({ ok: true })
    expect(archiveWorkspace).toHaveBeenCalledWith('w', undefined, { force: true })
  })

  it('is refused a call that is not in the table, an unknown computer and a stream asked for once', async () => {
    const { wire } = setup({ shutdownServer: () => Promise.resolve() })
    for (const name of ['shutdownServer', 'chat.toString', 'agents.watch']) {
      expect(await wire.call(here, name, [], [], forever), name).toMatchObject({ ok: false })
    }
    expect(await wire.call('elsewhere' as HostId, 'agents.list', [], [], forever)).toMatchObject({ failure: { code: 'oa/host-unknown' } })
    expect(await taken(wire.watch(here, 'agents.list', [], forever), 1)).toMatchObject([{ kind: 'failed' }])
  })

  it('has its subscription end quietly when it leaves, and with the reason otherwise', async () => {
    const feed = source()
    const { wire, ended } = setup({ observeAgents: () => feed.subscription })
    const leaving = new AbortController()
    const left = taken(wire.watch(here, 'agents.watch', [], leaving.signal), 9)
    await vi.waitFor(() => feed.observer)
    leaving.abort()
    expect(await left).toEqual([])
    expect(feed.release).toHaveBeenCalledOnce()
    const reading = taken(wire.watch(here, 'agents.watch', [], forever), 9)
    await new Promise(resolve => setImmediate(resolve))
    ended.abort()
    expect(await reading).toMatchObject([{ kind: 'failed', failure: { code: 'DAEMON_CONNECTION_LOST' } }])
  })

  it('that falls too far behind loses the subscription and not single items', async () => {
    const feed = source()
    const { backend } = setup({ observeTimeline: () => feed.subscription }, false, 2)
    const items = backend.open(here, 'timeline.watch', [], forever)
    const first = items.next()
    await vi.waitFor(() => feed.observer)
    feed.observer.snapshot({})
    await first
    for (const seq of [1, 2, 3]) feed.observer.update({ seq })
    await expect(items.next()).rejects.toMatchObject({ code: 'DAEMON_CONNECTION_LOST' })
    expect(feed.release).toHaveBeenCalledOnce()
  })
})

describe('the adapted calls', () => {
  const config = { providers: { glm: { extends: 'claude', env: { ANTHROPIC_AUTH_TOKEN: 'secret-key' } } } }

  it('hide keys wherever a configuration comes out', async () => {
    const feed = source()
    const patchDaemonConfig = vi.fn(() => Promise.resolve({ config }))
    const getDaemonConfig = () => Promise.resolve({ config })
    const { host, backend } = setup({ getDaemonConfig, patchDaemonConfig, observeEvents: () => feed.subscription })
    const reading = taken(backend.open(here, 'events.watch', [[]], forever), 2)
    await vi.waitFor(() => feed.observer)
    const other = { type: 'agent_update', payload: { config } }
    feed.observer.update({ type: 'status', payload: { status: 'daemon_config_changed', config } })
    feed.observer.update(other)
    const [changed, untouched] = await reading
    const told = JSON.stringify([await host.config.get(), await host.config.patch({ resumeOnStartup: true }), changed])
    expect(told).not.toContain('secret-key')
    expect(told.split(MASKED_ENV)).toHaveLength(4)
    expect(untouched?.value).toBe(other)
  })

  it('refuse settings that belong to other calls', async () => {
    const patchDaemonConfig = vi.fn()
    const { host } = setup({ patchDaemonConfig })
    for (const change of [{ providers: {} }, { removeProviders: ['glm'] }, { plugins: {} }, { pluginsEnabled: true }]) {
      await expect(host.config.patch(change)).rejects.toMatchObject({ code: 'oa/field-locked' })
    }
    expect(patchDaemonConfig).not.toHaveBeenCalled()
  })

  it('carry the bytes of files as text, and none of the paseo service itself', async () => {
    const bytes = new Uint8Array([0, 255, 128, 10])
    const uploadFile = vi.fn((_file: { bytes: Uint8Array }) => Promise.resolve({ file: null }))
    const readFile = vi.fn(() => Promise.resolve({ bytes: bytes.subarray(1), mime: 'image/png', size: 3, path: 'x' }))
    const { host } = setup({ uploadFile, readFile })
    await host.chat.upload({ fileName: 'a.bin', mimeType: 'x/y', base64: Buffer.from(bytes).toString('base64') })
    expect([...uploadFile.mock.calls[0]?.[0].bytes ?? []]).toEqual([...bytes])
    const read = await host.files.read(' /w ', '../w/x')
    expect(readFile).toHaveBeenCalledWith('/w', '/w/x')
    expect(read).toEqual({ mime: 'image/png', size: 3, base64: Buffer.from([255, 128, 10]).toString('base64') })
    const closed = setup({ readFile }, true)
    await expect(closed.host.files.read('/home', 'config.json')).rejects.toMatchObject({ code: 'oa/file-private' })
    expect(readFile).toHaveBeenCalledOnce()
  })

  it('tell the whole queue at each change, as a state again after a reconnection', async () => {
    let snapshot: object = { status: 'loading', data: null, error: null }
    let changed = () => {}
    const leave = vi.fn()
    const store = { getSnapshot: () => snapshot, subscribe: (listener: () => void) => { changed = listener; return leave } }
    const { backend } = setup({ agentQueue: () => store })
    const reading = taken(backend.open(here, 'queue.watch', ['a'], forever), 3)
    await new Promise(resolve => setImmediate(resolve))
    const say = (status: string, held: boolean) => {
      snapshot = { status, data: { items: [{ id: held ? 'm' : 'n' }], byId: new Map(), meta: { held } }, error: null }
      changed()
    }
    say('ready', false)
    say('ready', true)
    say('stale', true)
    say('ready', false)
    expect(await reading).toEqual([
      { kind: 'snapshot', value: { held: false, items: [{ id: 'n' }] } }, { kind: 'update', value: { held: true, items: [{ id: 'm' }] } },
      { kind: 'snapshot', value: { held: false, items: [{ id: 'n' }] } },
    ])
    expect(leave).toHaveBeenCalledOnce()
  })
})

describe('the hooks', () => {
  const role = 'role' as PluginId
  const slow = 'slow' as PluginId

  it('add to a new conversation what a plugin may set, then to its first message', async () => {
    const createAgent = vi.fn<(options: unknown) => Promise<object>>().mockResolvedValue({})
    const { host, hooks } = setup({ createAgent })
    const leave = hooks.beforeCreate(role, () => ({ systemPrompt: 'Review', cwd: '/elsewhere' }))
    hooks.beforeSend(role, ({ agentId, message }) => ({ ...message, text: `${message.text} (${agentId ?? 'new'})` }))
    await host.chat.create({ cwd: '/work', model: 'm', initialPrompt: 'hi' })
    expect(createAgent).toHaveBeenLastCalledWith({ cwd: '/work', model: 'm', systemPrompt: 'Review', initialPrompt: 'hi (new)' })
    leave()
    await host.chat.create({ cwd: '/work' })
    expect(createAgent).toHaveBeenLastCalledWith({ cwd: '/work' })
  })

  it('create nothing when a plugin fails or takes too long, unless the user goes without it', async () => {
    const createAgent = vi.fn<(options: unknown) => Promise<object>>().mockResolvedValue({})
    const { host, hooks } = setup({ createAgent })
    hooks.beforeCreate(slow, () => new Promise(() => {}))
    await expect(host.chat.create({ cwd: '/work' })).rejects.toMatchObject({ code: 'oa/hook-failed', pluginId: slow })
    expect(createAgent).not.toHaveBeenCalled()
    await host.withoutHooks([slow]).chat.create({ cwd: '/work' })
    expect(createAgent).toHaveBeenCalledOnce()
  })

  it('send a message without the part of a plugin that fails, and tell of it', async () => {
    const sendAgentMessage = vi.fn(() => Promise.resolve({}))
    const { host, hooks, tellFailed } = setup({ sendAgentMessage })
    hooks.beforeSend(role, ({ message }) => ({ ...message, text: `${message.text}!` }))
    hooks.beforeSend(slow, () => { throw new Error('broken') })
    await host.chat.send('a', 'hi', { messageId: 'm' })
    expect(sendAgentMessage).toHaveBeenCalledWith('a', 'hi!', { messageId: 'm' })
    expect(tellFailed).toHaveBeenCalledWith([slow])
  })
})

it('hands what oa opens to the window that came last, and says when there is none', async () => {
  const { host, windows } = setup()
  expect(() => { windows.open({ kind: 'folder', path: '/w' }) }).toThrow(expect.objectContaining({ code: 'oa/window-needed' }) as Error)
  const [first, second] = [host.windows.watch(), host.windows.watch()].map(watch => ({ watch, items: watch[Symbol.asyncIterator]() }))
  if (!first || !second) throw new Error('Two windows')
  await first.items.next()
  await second.items.next()
  const waiting = second.items.next()
  windows.open({ kind: 'conversation', agentId: 'a' })
  expect(await waiting).toMatchObject({ value: { kind: 'update', value: { kind: 'conversation', agentId: 'a' } } })
  second.watch.dispose()
  await second.items.next()
  const back = first.items.next()
  windows.open({ kind: 'folder', path: '/w' })
  expect(await back).toMatchObject({ value: { value: { kind: 'folder', path: '/w' } } })
})

it('tells whether the paseo service is reached without needing it', async () => {
  const { host, connect } = setup()
  const items: WatchItem<KernelStatus, KernelStatus>[] = await taken(host.kernel.watch(), 1)
  expect(items).toEqual([{ kind: 'snapshot', value: online }])
  expect(connect).not.toHaveBeenCalled()
})

it('says that the paseo service is away with a code of its own', async () => {
  const { host, connect } = setup()
  connect.mockRejectedValue(createBackendError({ message: 'Away', code: 'oa/kernel-offline' }))
  await expect(host.agents.list()).rejects.toMatchObject({ code: 'oa/kernel-offline' })
  await expect(taken(host.agents.watch(), 1)).rejects.toMatchObject({ code: 'oa/kernel-offline' })
})

it('knows for each row whether it answers once or with a stream', () => {
  const streams = rows.filter(([name]) => isWatchName(name as CallName)).map(([name]) => name)
  expect(streams).toEqual(rows.filter(([, row]) => row.kind === 'watch' || ('isStream' in row)).map(([name]) => name))
})
