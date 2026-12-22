// @vitest-environment jsdom
/** A message whose delivery is unclear: looked up, handed back or sent again, and never delivered twice. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { DraftInitializationOptions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { OperationId } from '@openatelier/agent-contracts/public'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentDeliveries } from '../src/client/directory/deliveries.ts'
import { ref, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const operation = (id: string) => brandString<OperationId>(id)
const receipt = (status: 'accepted' | 'unknown') => succeeded({ messageId: 'm1', status })

/** A window with the Session open and a composer that holds `draft`. */
function setup(draft = '') {
  const composer = { draft, notices: [] as string[] }
  const initialize = (_binding: SessionBinding, { prompt = '', whenDraftExists }: DraftInitializationOptions) => {
    if (whenDraftExists === 'keep' && composer.draft !== '') return 'preserved'
    composer.draft = whenDraftExists === 'append' ? `${composer.draft}\n${prompt}` : prompt
    return 'applied'
  }
  const { ctx, conversation } = scopeWith({
    sessions: { binding: () => ({ ctx: {} }) },
    conversation: { input: {
      requestDraftInitialization: initialize,
      for: () => ({ state: { getSnapshot: () => composer }, notify: (_level: string, text: string) => { composer.notices.push(text) } }),
    } },
  })
  const ask = vi.fn(() => Promise.resolve(true))
  const deliveries = new AgentDeliveries(ctx, () => ref, translate, { ask })
  const send = (id: string, text: string, signal?: AbortSignal) => deliveries.send(sessionId, id, { text, whenBusy: 'queue' }, signal)
  const told = () => deliveries.current.getSnapshot().get(sessionId)
  const sentAs = () => conversation.send.mock.calls.map(([, input]) => (input as { operationId: string }).operationId)
  return { deliveries, conversation, composer, ask, send, told, sentAs }
}

beforeEach(() => { localStorage.clear() })

it('keeps nothing of a message that arrived or was refused', async () => {
  const { conversation, send, told } = setup()
  conversation.send.mockReturnValueOnce(receipt('accepted'))
  expect(await send('r1', 'hello')).toEqual({ ok: true, value: 'm1' })
  conversation.send.mockReturnValueOnce(refused('oa/login-required'))
  expect(await send('r2', 'hello')).toMatchObject({ ok: false, error: { message: 'This CLI is not signed in. Sign in from a terminal' } })
  expect(told()).toBeUndefined()
  expect(conversation.reconcile).not.toHaveBeenCalled()
  expect(localStorage).toHaveLength(0)
})

describe('a message to a directory that brings more than the user agreed to', () => {
  it('leaves once the user agreed, under another id, as the Host keeps the first one refused', async () => {
    const { conversation, ask, send, told, sentAs } = setup()
    conversation.send.mockReturnValueOnce(refused('oa/untrusted')).mockReturnValueOnce(receipt('accepted'))
    expect(await send('r1', 'hello')).toEqual({ ok: true, value: 'm1' })
    expect(ask).toHaveBeenCalledOnce()
    const [first, second] = sentAs()
    expect(first).toBe('r1')
    expect(second).not.toBe('r1')
    expect(sentAs()).toHaveLength(2)
    expect(told()).toBeUndefined()
  })

  it('stays with the composer when the user does not agree', async () => {
    const { conversation, ask, send, told } = setup()
    ask.mockResolvedValueOnce(false)
    conversation.send.mockReturnValueOnce(refused('oa/untrusted'))
    expect(await send('r1', 'hello')).toMatchObject({ ok: false, error: { message: 'The directory was not trusted, so this was not sent' } })
    expect(conversation.send).toHaveBeenCalledOnce()
    expect(told()).toBeUndefined()
  })

  it('keeps the id of one that may have arrived already, so it cannot arrive twice', async () => {
    const { conversation, send, sentAs } = setup()
    conversation.send.mockReturnValueOnce(receipt('unknown'))
    conversation.reconcile.mockReturnValueOnce(succeeded('unknown'))
    await send('r1', 'hello')
    conversation.send.mockReturnValueOnce(refused('oa/untrusted')).mockReturnValueOnce(receipt('accepted'))
    expect(await send('r2', 'hello')).toEqual({ ok: true, value: 'm1' })
    expect(sentAs()).toEqual(['r1', 'r1', 'r1'])
  })

  it('goes on saying it is unclear whether one sent before arrived, when the user does not agree', async () => {
    const { conversation, ask, send, told, sentAs } = setup()
    conversation.send.mockReturnValueOnce(receipt('unknown'))
    conversation.reconcile.mockReturnValueOnce(succeeded('unknown'))
    await send('r1', 'hello')
    ask.mockResolvedValueOnce(false)
    conversation.send.mockReturnValueOnce(refused('oa/untrusted'))
    const again = await send('r2', 'hello')
    expect(again).toMatchObject({ ok: false, error: { message: 'The directory was not trusted, so whether the earlier try arrived could not be checked again' } })
    expect(told()).toEqual({ unsettled: { operationId: 'r1', text: 'hello', whenBusy: 'queue', isUnclear: true } })
    expect(sentAs()).toEqual(['r1', 'r1'])
  })

  it('asks once and then says so', async () => {
    const { conversation, ask, send } = setup()
    conversation.send.mockReturnValue(refused('oa/untrusted'))
    expect(await send('r1', 'hello')).toMatchObject({ ok: false })
    expect(ask).toHaveBeenCalledOnce()
    expect(conversation.send).toHaveBeenCalledTimes(2)
  })
})

it('remembers that the first message went without the earlier conversation, until the user saw it', async () => {
  const { conversation, deliveries, send, told } = setup()
  conversation.send.mockReturnValueOnce(succeeded({ messageId: 'm1', status: 'accepted', withoutOrigin: true }))
  expect(await send('r1', 'hello')).toEqual({ ok: true, value: 'm1' })
  expect(told()).toEqual({ isWithoutOrigin: true })
  expect(localStorage).toHaveLength(1)
  deliveries.seeOrigin(sessionId)
  expect(told()).toBeUndefined()
  expect(localStorage).toHaveLength(0)
})

it('no longer asks to say in the next message what matters once that message arrived', async () => {
  const { conversation, send, told } = setup()
  conversation.send.mockReturnValueOnce(succeeded({ messageId: 'm1', status: 'accepted', withoutOrigin: true }))
  await send('r1', 'hello')
  conversation.send.mockReturnValueOnce(refused('oa/busy'))
  await send('r2', 'what matters')
  expect(told()).toEqual({ isWithoutOrigin: true })
  conversation.send.mockReturnValueOnce(succeeded({ messageId: 'm2', status: 'accepted' }))
  await send('r3', 'what matters')
  expect(told()).toBeUndefined()
})

it('looks an unclear message up at once: it arrived, or the text stays with the composer', async () => {
  const { conversation, send, told, sentAs } = setup()
  conversation.send.mockReturnValueOnce(receipt('unknown'))
  conversation.reconcile.mockReturnValueOnce(succeeded('accepted'))
  expect(await send('r1', 'hello')).toEqual({ ok: true, value: 'm1' })
  // A connection that broke gave no receipt: the directory still has it, under the same id.
  conversation.send.mockReturnValueOnce(refused('gateway/internal')).mockReturnValueOnce(receipt('accepted'))
  conversation.reconcile.mockReturnValueOnce(succeeded('accepted'))
  expect(await send('r2', 'hello')).toEqual({ ok: true, value: 'm1' })
  expect(sentAs()).toEqual(['r1', 'r2', 'r2'])
  conversation.send.mockReturnValueOnce(receipt('unknown'))
  conversation.reconcile.mockReturnValueOnce(succeeded('not-delivered'))
  expect(await send('r3', 'hello')).toMatchObject({ ok: false, error: { message: 'The message was not sent. Send it again' } })
  expect(told()).toBeUndefined()
})

it('sends the same text again under its first id, and holds a different one back, until the first is settled', async () => {
  const { conversation, send, told, sentAs } = setup()
  conversation.send.mockReturnValueOnce(receipt('unknown'))
  conversation.reconcile.mockReturnValue(succeeded('unknown'))
  expect(await send('r1', 'hello')).toMatchObject({ ok: false })
  expect(told()).toEqual({ unsettled: { operationId: 'r1', text: 'hello', whenBusy: 'queue', isUnclear: true } })
  expect(await send('r2', 'next')).toMatchObject({ ok: false, error: {
    message: 'It is not clear yet whether the message before this one was sent. Settle that one first',
  } })
  expect(sentAs()).toEqual(['r1'])
  // Refusing this try says nothing about the first one.
  conversation.send.mockReturnValueOnce(refused('oa/login-required'))
  expect(await send('r3', 'hello')).toMatchObject({ ok: false, error: { message: 'This CLI is not signed in. Sign in from a terminal' } })
  expect(told()?.unsettled?.operationId).toBe('r1')
  conversation.send.mockReturnValueOnce(receipt('accepted'))
  expect(await send('r4', 'hello')).toMatchObject({ ok: true })
  expect(sentAs()).toEqual(['r1', 'r1', 'r1'])
  // The same words later are another message.
  conversation.send.mockReturnValueOnce(receipt('accepted'))
  await send('r5', 'hello')
  expect(sentAs().at(-1)).toBe('r5')
})

it('returns a message that did not arrive to the composer after a restart, without touching a new draft', async () => {
  const before = setup()
  before.conversation.send.mockReturnValueOnce(receipt('unknown'))
  before.conversation.reconcile.mockReturnValueOnce(succeeded('unknown'))
  await before.send('r1', 'hello')
  const { deliveries, conversation, composer, send, told } = setup('something new')
  conversation.reconcile.mockReturnValue(succeeded('not-delivered'))
  deliveries.listedAs(sessionId, operation('r1'))
  deliveries.listedAs(sessionId, operation('r1'))
  await vi.waitFor(() => { expect(told()).toEqual({ lost: 'hello' }) })
  expect(conversation.reconcile.mock.calls).toEqual([[ref, 'r1']])
  deliveries.refreshComposer(sessionId)
  expect(composer.draft).toBe('something new')
  // The next message goes out meanwhile, and the lost one stays to be taken back.
  conversation.send.mockReturnValueOnce(receipt('accepted'))
  expect(await send('r2', 'something new')).toMatchObject({ ok: true })
  expect(told()).toEqual({ lost: 'hello' })
  deliveries.putBack(sessionId)
  expect(composer.draft).toBe('something new\nhello')
  expect(told()).toBeUndefined()
  deliveries.listedAs(sessionId, undefined)
  expect(conversation.reconcile).toHaveBeenCalledOnce()
})

it('puts a lost message into an empty composer and says so', async () => {
  localStorage.setItem(`oa.agent-delivery.${sessionId}`, JSON.stringify({ unsettled: { operationId: 'r1', text: 'hello', isUnclear: false } }))
  const { deliveries, conversation, composer, told } = setup()
  // The call was cut off before the directory heard of it.
  conversation.reconcile.mockReturnValue(refused('oa/not-found'))
  deliveries.opened(sessionId)
  await vi.waitFor(() => { expect(told()).toEqual({ lost: 'hello' }) })
  deliveries.refreshComposer(sessionId)
  expect(composer).toEqual({ draft: 'hello', notices: ['Your last message was not sent and is back in the composer'] })
  expect(told()).toBeUndefined()
})

it('leaves a lost message the composer still holds where it is', async () => {
  const { deliveries, conversation, composer, told } = setup('hello')
  conversation.send.mockReturnValueOnce(receipt('unknown'))
  conversation.reconcile.mockReturnValueOnce(succeeded('unknown')).mockReturnValueOnce(succeeded('not-delivered'))
  await deliveries.send(sessionId, 'r1', { text: 'hello' }, undefined)
  deliveries.listedAs(sessionId, undefined)
  await vi.waitFor(() => { expect(told()).toEqual({ lost: 'hello' }) })
  deliveries.refreshComposer(sessionId)
  expect(composer.draft).toBe('hello')
  expect(told()).toBeUndefined()
})

it('clears a composer that still holds a message sent again, and leaves a changed draft', async () => {
  const { deliveries, conversation, composer, send, told, sentAs } = setup('hello')
  conversation.send.mockReturnValueOnce(receipt('unknown')).mockReturnValueOnce(receipt('accepted'))
  conversation.reconcile.mockReturnValueOnce(succeeded('unknown'))
  await send('r1', 'hello')
  await deliveries.resend(sessionId)
  expect(sentAs()).toEqual(['r1', 'r1'])
  deliveries.refreshComposer(sessionId)
  expect(composer.draft).toBe('')
  expect(told()).toBeUndefined()
  // Taken back while it was on its way, but it had arrived.
  const leaving = new AbortController()
  conversation.send.mockImplementationOnce(() => { leaving.abort(); return refused('gateway/internal') }).mockReturnValueOnce(receipt('accepted'))
  conversation.reconcile.mockReturnValueOnce(succeeded('accepted'))
  await send('r2', 'hello', leaving.signal)
  composer.draft = 'hello, and more'
  deliveries.refreshComposer(sessionId)
  expect(composer.draft).toBe('hello, and more')
  expect(told()).toBeUndefined()
})

it('sends what went with a message again with it, and only looks it up once the page has lost that', async () => {
  const { deliveries, conversation, sentAs, told } = setup()
  const image = { type: 'image' as const, data: 'AQ==', mimeType: 'image/png' }
  const message = { text: 'look', attachments: [image] }
  conversation.send.mockReturnValueOnce(receipt('unknown')).mockReturnValueOnce(receipt('unknown'))
  conversation.reconcile.mockReturnValue(succeeded('unknown'))
  await deliveries.send(sessionId, 'r1', message, undefined)
  expect(conversation.send.mock.lastCall?.[1]).toMatchObject({ prompt: [{ type: 'text', text: 'look' }, image] })
  expect(localStorage.getItem(`oa.agent-delivery.${sessionId}`)).not.toContain('AQ==')
  // The same words with another image are another message.
  expect(await deliveries.send(sessionId, 'r2', { ...message, attachments: [{ ...image, data: 'Ag==' }] }, undefined)).toMatchObject({ ok: false })
  await deliveries.resend(sessionId)
  expect(sentAs()).toEqual(['r1', 'r1'])
  expect(conversation.send.mock.lastCall?.[1]).toMatchObject({ prompt: [{ type: 'text', text: 'look' }, image] })
  const after = setup()
  after.conversation.reconcile.mockReturnValueOnce(succeeded('accepted'))
  expect(told()?.unsettled).toMatchObject({ hasAttachments: true })
  await after.deliveries.resend(sessionId)
  expect(after.conversation.send).not.toHaveBeenCalled()
  expect(after.told()).toEqual({ arrived: 'look' })
})

it('asks again about a message sent from another window, whose text is not known here', async () => {
  const { deliveries, conversation, told } = setup()
  conversation.reconcile.mockReturnValueOnce(succeeded('unknown')).mockReturnValueOnce(succeeded('not-delivered'))
  deliveries.listedAs(sessionId, operation('other'))
  await vi.waitFor(() => { expect(told()).toEqual({ unsettled: { operationId: 'other', isUnclear: true } }) })
  await deliveries.resend(sessionId)
  expect(conversation.send).not.toHaveBeenCalled()
  expect(told()).toBeUndefined()
})
