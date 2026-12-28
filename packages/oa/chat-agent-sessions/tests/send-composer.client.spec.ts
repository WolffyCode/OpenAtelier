// @vitest-environment jsdom
/** The editor is released before the backend answers. */
import { agentSnapshot, createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import { beforeEach, expect, it, vi } from 'vitest'
import { ComposerSends } from '../src/client/send/composer.ts'
import { Unsent } from '../src/client/send/unsent.ts'
import { prepareAttachments } from '../src/client/attachments/upload.ts'

const photo = { kind: 'image', fileName: 'scan.png', mimeType: 'image/png', readBytes: async () => new Uint8Array([1]) } as const
type Item = typeof photo
type Input = Parameters<ComposerSends<Item>['start']>[0]

function setup() {
  const fake = createFakeBackend()
  const chat = fake.backend.host(fake.hostId).chat
  const unsent = new Unsent<Item>()
  const sends = new ComposerSends(unsent)
  const input = {
    agentId: 'a', chat, turn: agentSnapshot({ status: 'running' }), preference: 'steer', mode: 'steer',
    connection: { state: 'online' }, offlineText: 'offline', uploadBlock: null, plain: Promise.resolve(),
    composer: { read: () => ({ text: 'hello', attachments: [] }), clear: vi.fn(() => 0), revision: () => 0, restore: vi.fn() },
    prepare: items => prepareAttachments(items, chat),
    observed: () => undefined, accept: vi.fn(), retire: vi.fn(), move: vi.fn(), providerSwitch: null,
  } satisfies Input
  function submit(changes: Partial<Input> = {}) {
    const started = sends.start({ ...input, ...changes })
    if (started.kind === 'error') throw new Error(started.text)
    return started.completion
  }
  return { fake, unsent, sends, input, submit }
}

beforeEach(() => { localStorage.clear() })

it('leaves a blocked draft alone, then hands off immediately and waits for the editor to return to plain', async () => {
  const { fake, sends, input } = setup()
  expect(sends.start({ ...input, connection: { state: 'reconnecting' } })).toEqual({ kind: 'error', text: 'offline' })
  expect(sends.start({ ...input, uploadBlock: 'uploading' })).toEqual({ kind: 'error', text: 'uploading' })
  fake.answer('chat.send', () => ({}))
  const editor = Promise.withResolvers<undefined>()
  const started = sends.start({ ...input, plain: editor.promise })
  expect(started.kind).toBe('success')
  expect(fake.requests('chat.send')).toHaveLength(0)
  expect(input.composer.clear).not.toHaveBeenCalled()
  editor.resolve(undefined)
  if (started.kind !== 'success') throw new Error('Message did not start')
  const result = await started.completion
  expect(result.kind).toBe('accepted')
  expect(input.accept).toHaveBeenCalledExactlyOnceWith(fake.requests('chat.send')[0]?.args[2]?.messageId)
  expect(input.retire).not.toHaveBeenCalled()
})

it.each(['accepted', 'queued', 'rejected', 'unknown'] as const)('settles a provider switch on %s', async (kind) => {
  const { fake, input, submit, unsent } = setup()
  fake.answer('chat.switchProvider', () => {
    if (kind === 'unknown') throw createBackendError({ message: 'lost', outcome: 'unknown' })
    if (kind === 'rejected') throw createBackendError({ message: 'failure', userMessage: 'No such directory' })
    if (kind === 'queued') return { deliveryStatus: 'queued' }
    return { agent: agentSnapshot() }
  })
  const result = await submit({ providerSwitch: { provider: 'other' } })
  expect(result.kind).toBe(kind)
  const outcomes = { accepted: 'arrive', queued: 'waits', rejected: 'fail', unknown: 'stay' }
  expect(input.move).toHaveBeenCalledExactlyOnceWith(outcomes[kind], result)
  expect(input.accept).toHaveBeenCalledTimes(kind === 'accepted' ? 1 : 0)
  expect(input.retire).toHaveBeenCalledTimes(kind === 'accepted' ? 0 : 1)
  if (kind === 'unknown' || kind === 'rejected') {
    expect(unsent.current.getSnapshot().get('a')?.restored).toMatchObject({
      kind, words: kind === 'unknown' ? 'lost' : 'No such directory', text: 'hello',
    })
  } else {
    expect(unsent.current.getSnapshot().size).toBe(0)
  }
})

it('does not let two later messages pass an upload or let one refusal block the next send', async () => {
  const { fake, input, submit, unsent } = setup()
  const upload = Promise.withResolvers<import('@openatelier/backend-contract').FileUploadResult>()
  fake.answer('chat.upload', () => upload.promise)
  fake.answer('chat.send', (_agent, text) => {
    if (text === 'second') throw new Error('refused')
    return {}
  })
  const send = (text: string, attachments: Item[], agentId = 'a') => submit({
    agentId, composer: { ...input.composer, read: () => ({ text, attachments }) },
  })
  const first = send('first', [photo])
  const second = send('second', [])
  const third = send('third', [])
  await send('independent', [], 'b')
  expect(fake.requests('chat.send').map(call => call.args[1])).toEqual(['independent'])
  const file = { type: 'uploaded_file', fileName: 'scan.png', path: 'scan.png', mimeType: 'image/png', size: 1, id: 'uploaded' } as const
  upload.resolve({ file, error: null, requestId: 'upload' })
  const results = await Promise.all([first, second, third])
  expect(results.map(result => result.kind)).toEqual(['accepted', 'rejected', 'accepted'])
  expect(fake.requests('chat.send').map(call => call.args[1])).toEqual(['independent', 'first', 'second', 'third'])
  expect(fake.requests('chat.send')[1]?.args[2]?.attachments).toEqual([{ ...file, role: 'image' }])
  expect(unsent.current.getSnapshot().get('a')?.restored).toMatchObject({ text: 'second', words: 'refused' })
  await send('fourth', [])
  expect(unsent.current.getSnapshot().size).toBe(0)
})

it.each([
  ['queue', 'interrupt', 'queue'],
  ['steer', 'steer', 'steer'],
  ['interrupt', 'interrupt', 'interrupt'],
] as const)('keeps rapid submissions in order under the %s preference with idle snapshots', async (preference, first, later) => {
  const { fake, submit } = setup()
  fake.answer('chat.send', () => ({}))
  const mode = preference === 'queue' ? 'queue' : 'steer'
  const send = () => submit({ turn: agentSnapshot(), preference, mode })
  await Promise.all([send(), send(), send()])
  expect(fake.requests('chat.send').map(call => call.args[2]?.activeTurnBehavior)).toEqual([first, later, later])
})

it.each(['accepted', 'queued'] as const)('consults an earlier %s row before restoring a lost reply', async (evidence) => {
  const { fake, submit, input, unsent } = setup()
  fake.answer('chat.send', () => { throw createBackendError({ message: 'lost', outcome: 'unknown' }) })
  const observed = vi.fn(() => evidence)
  expect(await submit({ observed })).toMatchObject({ kind: evidence })
  expect(observed).toHaveBeenCalledExactlyOnceWith(fake.requests('chat.send')[0]?.args[2]?.messageId)
  expect(input.composer.restore).not.toHaveBeenCalled()
  expect(unsent.current.getSnapshot().size).toBe(0)
})

it('keeps user text verbatim while masking the send or enqueue failure before display and storage', async () => {
  const { fake, submit, input, unsent } = setup()
  fake.answer('chat.send', () => { throw createBackendError({ message: 'failed', userMessage: 'token=sample1234' }) })
  const text = '  token=written5678  '
  await submit({ preference: 'queue', mode: 'queue', composer: { ...input.composer, read: () => ({ text, attachments: [] }) } })
  expect(unsent.current.getSnapshot().get('a')?.restored).toMatchObject({ text, words: 'token=••••' })
  expect(localStorage.getItem('oa.unsent')).not.toContain('sample1234')
  expect(localStorage.getItem('oa.unsent')).toContain(text)
})

it('keeps the third message behind the first when the middle preparation fails', async () => {
  const { fake, submit, input } = setup()
  fake.answer('chat.send', () => ({}))
  const hold = Promise.withResolvers<undefined>()
  const first = submit({ prepare: async () => { await hold.promise; return {} } })
  const middle = submit({ prepare: async () => { throw new Error('unavailable') } })
  const third = submit({ composer: { ...input.composer, read: () => ({ text: 'third', attachments: [] }) } })
  await submit({ agentId: 'b' })
  expect(fake.requests('chat.send').map(call => call.args[0])).toEqual(['b'])
  hold.resolve(undefined)
  await Promise.all([first, middle, third])
  expect(fake.requests('chat.send').map(call => call.args[1])).toEqual(['hello', 'hello', 'third'])
})

it('records both drafts while the first image uploads and removes each record only after its result', async () => {
  const { fake, submit, input } = setup()
  const wait = Promise.withResolvers<undefined>()
  fake.answer('chat.send', () => ({}))
  const first = submit({
    composer: { ...input.composer, read: () => ({ text: 'one', attachments: [photo] }) },
    prepare: async () => { await wait.promise; return {} },
  })
  const second = submit({ composer: { ...input.composer, read: () => ({ text: 'two', attachments: [] }) } })
  await vi.waitFor(() => {
    const stored: unknown = JSON.parse(localStorage.getItem('oa.unsent') ?? 'null')
    expect(stored).toMatchObject([['a', { sending: [{ text: 'one', hasAttachments: true }, { text: 'two', hasAttachments: false }] }]])
  })
  wait.resolve(undefined)
  await Promise.all([first, second])
  expect(localStorage.getItem('oa.unsent')).toBeNull()
})

it('interrupts only the waiting turn and queues the next two messages before the snapshot changes', async () => {
  const { fake, submit } = setup()
  fake.answer('chat.send', () => ({}))
  const turn = agentSnapshot({
    status: 'running', pendingPermissions: [{ id: 'ask', kind: 'tool', name: 'Shell', provider: 'claude' }],
  })
  const send = () => submit({ turn, preference: 'queue', mode: 'queue' })
  await Promise.all([send(), send(), send()])
  expect(fake.requests('chat.send').map(call => call.args[2]?.activeTurnBehavior)).toEqual(['interrupt', 'queue', 'queue'])
})

it('tracks both lost receipts so the earlier history echo clears only the first restored draft', async () => {
  const { fake, input, submit, unsent } = setup()
  const fail = () => { throw createBackendError({ message: 'lost', outcome: 'unknown' }) }
  fake.answer('chat.send', fail)
  let revision = 0
  const send = (text: string) => submit({
    composer: {
      ...input.composer, read: () => ({ text, attachments: [] }), revision: () => revision,
      restore: () => { revision += 1 },
    },
  })
  const [first, second] = await Promise.all([send('one'), send('two')])
  if (first.kind !== 'unknown' || second.kind !== 'unknown') throw new Error('Expected lost replies')
  expect(unsent.current.getSnapshot().get('a')).toMatchObject({
    restored: { text: 'one', messageId: first.messageId }, separate: { text: 'two', messageId: second.messageId },
  })
  expect(unsent.observed('a', first.messageId, first.draft)).toBe(true)
  expect(unsent.current.getSnapshot().get('a')?.separate?.messageId).toBe(second.messageId)
  expect(unsent.observed('a', second.messageId, second.draft)).toBe(false)
  expect(unsent.current.getSnapshot().size).toBe(0)
})

it('keeps alternate sends queued behind a pending permission until a default send interrupts that turn', async () => {
  const { fake, submit } = setup()
  fake.answer('chat.send', () => ({ deliveryStatus: 'queued' }))
  const turn = agentSnapshot({
    status: 'running', pendingPermissions: [{ id: 'ask', kind: 'tool', name: 'Shell', provider: 'claude' }],
  })
  const alternate = () => submit({ turn, preference: 'queue', mode: 'steer' })
  const plain = () => submit({ turn, preference: 'queue', mode: 'queue' })
  await Promise.all([alternate(), alternate(), alternate(), plain(), plain(), plain()])
  expect(fake.requests('chat.send').map(call => call.args[2]?.activeTurnBehavior)).toEqual([
    'queue', 'queue', 'queue', 'interrupt', 'queue', 'queue',
  ])
})
