import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  AgentMessageReceipt, HostId, PluginId, SendMessageOptions, Watch, WatchItem,
} from '@openatelier/backend-contract'
import {
  agentSnapshot, createBackendError, createFakeBackend, timelinePage, timelineRow,
} from '@openatelier/backend-client/testing'

const lostUnderway = { code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' }

function start() {
  const fake = createFakeBackend()
  return { fake, host: fake.backend.host(fake.hostId) }
}

/** Reads the next item, so a test can go on while the subscription stays open. */
function reader<Snapshot, Update>(watch: Watch<Snapshot, Update>) {
  const iterator = watch[Symbol.asyncIterator]()
  return async (): Promise<WatchItem<Snapshot, Update> | undefined> => {
    const result = await iterator.next()
    return result.done === true ? undefined : result.value
  }
}

describe('calls', () => {
  it('answer what the test says and keep what was asked', async () => {
    const { fake, host } = start()
    fake.answer('chat.send', (agentId, text) => ({ messageId: `${agentId}:${text}` }))
    await expect(host.chat.send('agent-1', 'hi', { messageId: 'm1' })).resolves.toEqual({ messageId: 'agent-1:hi' })
    expect(fake.requests('chat.send')).toEqual([{ args: ['agent-1', 'hi', { messageId: 'm1' }], skippedHooks: [] }])
  })

  it('have the parameters and results of the official client, less what cannot leave the process', () => {
    const { host } = start()
    expectTypeOf(host.chat.send).parameter(1).toBeString()
    expectTypeOf(host.chat.send).parameter(2).toEqualTypeOf<SendMessageOptions | undefined>()
    expectTypeOf(host.chat.send).returns.resolves.toEqualTypeOf<AgentMessageReceipt>()
    expectTypeOf(host.chat.commands).parameter(0).toBeObject()
    expectTypeOf(host.agents.get).parameter(0).toBeObject()
    expectTypeOf<Parameters<typeof host.chat.create>[0]>().not.toHaveProperty('onEvent')
    expectTypeOf<NonNullable<Parameters<typeof host.timeline.watch>[1]>>().not.toHaveProperty('signal')
  })

  it('name themselves when the test gave no answer', async () => {
    const { host } = start()
    await expect(host.agents.archive('agent-1')).rejects.toThrow('agents.archive')
  })

  it('pass values as JSON, keeping an argument left out apart from null', async () => {
    const { fake, host } = start()
    fake.answer('workspace.archive', () => { throw createBackendError({ message: 'blocked' }) })
    await host.workspace.archive('w1', undefined, { force: true }).catch(() => {})
    expect(fake.requests('workspace.archive')[0]?.args).toEqual(['w1', undefined, { force: true }])

    const asked = agentSnapshot()
    fake.answer('agents.archive', () => ({ archivedAt: asked.createdAt }))
    fake.answer('chat.create', () => asked)
    await expect(host.chat.create({ cwd: '/work' })).resolves.not.toBe(asked)
  })

  it('reject with every field of the error', async () => {
    const { fake, host } = start()
    const agent = agentSnapshot({ provider: 'codex' })
    fake.answer('chat.switchProvider', () => { throw createBackendError({ message: 'No room', userMessage: 'Try later', agent }) })
    await expect(host.chat.switchProvider('agent-1', { provider: 'codex', text: 'go on' }))
      .rejects.toMatchObject({ message: 'No room', userMessage: 'Try later', agent })
  })

  it('tell which plugins the caller goes without', async () => {
    const { fake, host } = start()
    const roles = 'roles' as PluginId
    fake.answer('chat.create', () => agentSnapshot())
    await host.withoutHooks([roles]).chat.create({ cwd: '/work' })
    expect(fake.requests('chat.create')[0]?.skippedHooks).toEqual([roles])
  })

  it('fail for a computer nobody knows', async () => {
    const { fake } = start()
    await expect(fake.backend.host('elsewhere' as HostId).agents.list()).rejects.toMatchObject({ code: 'oa/host-unknown' })
  })
})

describe('subscriptions', () => {
  it('yield the state first and then what the test sends', async () => {
    const { fake, host } = start()
    const row = timelineRow({ type: 'assistant_message', text: 'Done' }, 4)
    fake.answerWatch('queue.watch', () => ({ held: false, items: [] }))
    const next = reader(host.queue.watch('agent-1'))
    await expect(next()).resolves.toEqual({ kind: 'snapshot', value: { held: false, items: [] } })

    const nextRow = reader(host.timeline.watch(['agent-1'], { cursors: { 'agent-1': { epoch: 'epoch-1', seq: 3 } } }))
    fake.watches('timeline.watch')[0]?.update(row)
    await expect(nextRow()).resolves.toEqual({ kind: 'update', value: row })
  })

  it('finish when the caller disposes them, even while it waits', async () => {
    const { fake, host } = start()
    const watch = host.agents.watch()
    const waiting = reader(watch)()
    expect(fake.watches('agents.watch')[0]?.isOpen).toBe(true)
    watch.dispose()
    await expect(waiting).resolves.toBeUndefined()
    expect(fake.watches('agents.watch')[0]?.isOpen).toBe(false)
  })
})

describe('a lost connection', () => {
  it('to the paseo service leaves a sent message in doubt, refuses the next one and brings the state again', async () => {
    const { fake, host } = start()
    let length = 0
    fake.answerWatch('queue.watch', () => ({ held: length++ > 0, items: [] }))
    fake.answer('chat.send', () => new Promise<never>(() => {}))
    const status = reader(host.kernel.watch())
    const queue = reader(host.queue.watch('agent-1'))
    await expect(status()).resolves.toMatchObject({ value: { state: 'online' } })
    await expect(queue()).resolves.toMatchObject({ value: { held: false } })

    const sent = host.chat.send('agent-1', 'hi')
    fake.losePaseo()
    await expect(sent).rejects.toMatchObject(lostUnderway)
    await expect(status()).resolves.toMatchObject({ value: { state: 'reconnecting' } })
    const refused: unknown = await host.chat.send('agent-1', 'again').catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: 'DAEMON_CONNECTION_LOST' })
    expect(refused).not.toHaveProperty('outcome')
    expect(fake.requests('chat.send')).toHaveLength(1)

    fake.restorePaseo()
    await expect(status()).resolves.toMatchObject({ value: { state: 'online' } })
    await expect(queue()).resolves.toEqual({ kind: 'snapshot', value: { held: true, items: [] } })
  })

  it('starts a subscription opened meanwhile once it is back', async () => {
    const { fake, host } = start()
    fake.answerWatch('queue.watch', () => ({ held: false, items: [] }))
    fake.losePaseo()
    const next = reader(host.queue.watch('agent-1'))
    fake.restorePaseo()
    await expect(next()).resolves.toMatchObject({ kind: 'snapshot' })
  })

  it('to the backend ends every subscription after what had arrived', async () => {
    const { fake, host } = start()
    const next = reader(host.queue.watch('agent-1'))
    fake.watches('queue.watch')[0]?.update({ held: true, items: [] })
    fake.loseBackend()
    await expect(next()).resolves.toMatchObject({ kind: 'update' })
    await expect(next()).rejects.toMatchObject(lostUnderway)
  })

  it('for good fails with its own code, and the status still tells why', async () => {
    const { fake, host } = start()
    const queue = reader(host.queue.watch('agent-1'))
    fake.goOffline({ state: 'offline', reason: 'failed', logTail: ['last words'] })
    await expect(queue()).rejects.toMatchObject({ code: 'oa/kernel-offline' })
    await expect(host.agents.list()).rejects.toMatchObject({ code: 'oa/kernel-offline' })
    await expect(reader(host.kernel.watch())()).resolves.toMatchObject({ value: { reason: 'failed', logTail: ['last words'] } })
  })
})

it('numbers the rows of a page and points its cursors at the ends', () => {
  const page = timelinePage([{ type: 'user_message', text: 'hi' }, { type: 'assistant_message', text: 'hello' }], {
    window: { minSeq: 7, maxSeq: 8, nextSeq: 9 },
  })
  expect(page.entries.map(entry => entry.seqStart)).toEqual([7, 8])
  expect(page).toMatchObject({ startCursor: { seq: 7 }, endCursor: { seq: 8 } })
})
