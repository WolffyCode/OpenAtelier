/** Composer submissions with deferred preparation and host replies. */
import { expect, it, vi } from 'vitest'
import { submitMessage } from '../src/client/send/submit.ts'

const image = { data: 'aW1hZ2U=', mimeType: 'image/png' }
const selection = { type: 'text', mimeType: 'text/plain', title: 'Lines 2-4', text: 'selected' } as const
const original = { text: 'first', attachments: [image, selection] }
const target = { provider: 'test-provider', model: null, modeId: 'plan', thinkingOptionId: null, providerOptions: { fast: true } }

type Item = typeof image | typeof selection
type Input = Parameters<typeof submitMessage<Item>>[0]
type Draft = ReturnType<Input['composer']['read']>

function setup() {
  let draft: Draft = original
  let revision = 0
  function edit(next: Draft) {
    draft = next
    revision += 1
  }
  const composer = {
    read: () => draft,
    revision: () => revision,
    clear: vi.fn((_id: string, _placement: 'timeline' | 'queue') => {
      edit({ text: '', attachments: [] })
      return revision
    }),
    restore: vi.fn(edit),
  }
  const chat = {
    send: vi.fn<Input['chat']['send']>().mockResolvedValue({}),
    switchProvider: vi.fn<Input['chat']['switchProvider']>().mockResolvedValue({}),
  }
  const prepare = vi.fn<Input['prepare']>().mockResolvedValue({ images: [image], attachments: [selection] })
  const input: Input = {
    agentId: 'chat', chat, composer, prepare, running: true, awaitingPermission: false,
    preference: 'steer', alternate: false, providerSwitch: null,
  }
  return { input, chat, composer, prepare, edit }
}

it('ignores blank input but submits attachments on their own', async () => {
  const { input, chat, composer, edit } = setup()
  edit({ text: '   ', attachments: [] })
  expect(await submitMessage(input)).toEqual({ kind: 'empty' })
  expect(composer.clear).not.toHaveBeenCalled()
  edit({ ...original, text: '' })
  expect(await submitMessage(input)).toMatchObject({ kind: 'accepted' })
  expect(chat.send).toHaveBeenCalledExactlyOnceWith('chat', '', expect.objectContaining({ images: [image], attachments: [selection] }))
})

it('clears before upload, keeps the receipt intact and leaves a later draft alone', async () => {
  const { input, chat, composer, prepare, edit } = setup()
  const upload = Promise.withResolvers<Awaited<ReturnType<Input['prepare']>>>()
  prepare.mockReturnValueOnce(upload.promise)
  const receipt = { messageId: 'host-id', activeTurnBehavior: 'steer', guidance: 'in progress' } as const
  chat.send.mockResolvedValueOnce(receipt)
  edit({ ...original, text: '  first  ' })
  const pending = submitMessage(input)
  expect(composer.read()).toEqual({ text: '', attachments: [] })
  expect(chat.send).not.toHaveBeenCalled()
  edit({ text: 'next', attachments: [] })
  upload.resolve({ images: [image], attachments: [selection] })
  const [id, placement] = composer.clear.mock.calls[0]!
  expect(placement).toBe('timeline')
  expect(await pending).toEqual({ kind: 'accepted', messageId: id, receipt })
  expect(chat.send).toHaveBeenCalledExactlyOnceWith('chat', 'first', {
    messageId: id, activeTurnBehavior: 'steer', images: [image], attachments: [selection],
  })
  expect(composer.read().text).toBe('next')
})

it('uses the receipt when an immediate send ends up in the queue', async () => {
  const { input, chat, composer } = setup()
  chat.send.mockResolvedValueOnce({ deliveryStatus: 'queued' })
  expect(await submitMessage(input)).toMatchObject({ kind: 'queued', receipt: { deliveryStatus: 'queued' } })
  expect(composer.read()).toEqual({ text: '', attachments: [] })
})

it('returns the refusal and restores text, image and selection, then submits a different message', async () => {
  const { input, chat, composer, edit } = setup()
  const error = Object.assign(new Error('missing directory'), { userMessage: 'Working directory does not exist' })
  chat.send.mockRejectedValueOnce(error)
  const result = await submitMessage(input)
  expect(result).toMatchObject({ kind: 'rejected', restored: true, draft: original, error })
  expect(composer.read()).toEqual(original)
  edit({ text: 'second', attachments: [] })
  expect(await submitMessage(input)).toMatchObject({ kind: 'accepted' })
  expect(chat.send.mock.calls.map(([, text]) => text)).toEqual(['first', 'second'])
})

it('restores local originals if preparation fails before a message was sent', async () => {
  const { input, chat, composer, prepare } = setup()
  prepare.mockRejectedValueOnce(Object.assign(new Error('upload lost'), { code: 'DAEMON_CONNECTION_LOST' }))
  expect(await submitMessage(input)).toMatchObject({ kind: 'rejected', restored: true })
  expect(composer.read().attachments).toBe(original.attachments)
  expect(chat.send).not.toHaveBeenCalled()
})

it.each([
  { code: 'DAEMON_CONNECTION_LOST' },
  { outcome: 'unknown' },
  { code: 'DAEMON_REQUEST_TIMEOUT' },
  { message: 'agent_request_outcome_unknown' },
])('does not replay a message with an unknown outcome %o', async (fields) => {
  const { input, chat, composer } = setup()
  const error = { name: 'DaemonConnectionError', message: 'lost', ...fields }
  chat.send.mockRejectedValueOnce(error)
  const result = await submitMessage(input)
  const id = chat.send.mock.calls[0]![2].messageId
  expect(result).toMatchObject({ kind: 'unknown', restored: true, messageId: id, error })
  expect(composer.read()).toEqual(original)
  expect(chat.send).toHaveBeenCalledTimes(1)
  expect(await submitMessage(input)).toMatchObject({ kind: 'accepted' })
  expect(chat.send.mock.calls[1]![2].messageId).not.toBe(id)
})

it.each([
  { text: 'new draft', attachments: [] },
  { text: '', attachments: [selection] },
  { text: '', attachments: [] },
])('does not overwrite a changed draft even if it is now blank %o', async (next) => {
  const { input, chat, composer, edit } = setup()
  chat.send.mockRejectedValueOnce(new Error('refused'))
  const pending = submitMessage(input)
  edit({ text: 'new draft', attachments: [] })
  edit(next)
  expect(await pending).toMatchObject({ kind: 'rejected', restored: false, draft: original })
  expect(composer.read()).toEqual(next)
  expect(composer.restore).not.toHaveBeenCalled()
})

it('allows another send while the first is pending and ignores a stale failure for draft restoration', async () => {
  const { input, chat, composer, edit } = setup()
  const firstReply = Promise.withResolvers<Awaited<ReturnType<Input['chat']['send']>>>()
  chat.send.mockReturnValueOnce(firstReply.promise)
  const first = submitMessage(input)
  edit({ text: 'second', attachments: [] })
  expect(await submitMessage(input)).toMatchObject({ kind: 'accepted' })
  firstReply.reject(new Error('late refusal'))
  expect(await first).toMatchObject({ kind: 'rejected', restored: false })
  expect(composer.read()).toEqual({ text: '', attachments: [] })
})

it.each([
  ['steer', true, false, false, 'steer'],
  ['interrupt', true, false, false, 'interrupt'],
  ['queue', true, false, false, 'queue'],
  ['queue', true, true, false, 'interrupt'],
  ['queue', true, false, true, 'interrupt'],
  ['steer', true, false, true, 'queue'],
  ['queue', false, false, false, 'interrupt'],
] as const)('sends with %s, running %s, awaiting permission %s, alternate %s', async (preference, running, awaitingPermission, alternate, expected) => {
  const { input, chat, composer } = setup()
  await submitMessage({ ...input, preference, running, awaitingPermission, alternate })
  expect(chat.send.mock.calls[0]![2].activeTurnBehavior).toBe(expected)
  expect(composer.clear.mock.calls[0]![1]).toBe(expected === 'queue' ? 'queue' : 'timeline')
})

it('queues a switch and its first message together even when the shortcut asks to interrupt', async () => {
  const { input, chat, composer } = setup()
  chat.switchProvider.mockResolvedValueOnce({ deliveryStatus: 'queued' })
  const result = await submitMessage({ ...input, providerSwitch: target, preference: 'interrupt' })
  expect(result.kind).toBe('queued')
  expect(chat.send).not.toHaveBeenCalled()
  expect(chat.switchProvider).toHaveBeenCalledExactlyOnceWith('chat', {
    ...target, activeTurnBehavior: 'queue', messageId: composer.clear.mock.calls[0]![0],
    text: 'first', images: [image], attachments: [selection],
  })
})

it('omits busy behavior on an idle switch and retains the changed agent if its first message fails', async () => {
  const { input, chat, composer } = setup()
  const agent = { provider: target.provider }
  const error = { name: 'AgentProviderSwitchError', message: 'first message refused', agent }
  chat.switchProvider.mockRejectedValueOnce(error)
  const result = await submitMessage({ ...input, running: false, providerSwitch: target })
  expect(chat.switchProvider.mock.calls[0]![1]).not.toHaveProperty('activeTurnBehavior')
  expect(chat.send).not.toHaveBeenCalled()
  expect(result).toMatchObject({ kind: 'rejected', restored: true, error: { agent } })
  expect(composer.read()).toEqual(original)
})
