// @vitest-environment jsdom
/** A blank conversation started by an agent: chosen, made with the first message, shown, and written to. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { BeginSubmissionInput } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerMessage, ComposerSender } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { AgentEntry, AgentId, SessionEntry, SupplierId } from '@openatelier/agent-contracts/public'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentDrafts } from '../src/client/directory/drafts.ts'
import { Continuations } from '../src/client/directory/origins.ts'
import { AgentSessions } from '../src/client/source.ts'
import { busyEnterOf, hostId, ref, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const draft = brandString<SessionId>('draft')
const choice = { agentId: brandString<AgentId>('agent'), modelId: 'small' }

function setup(suppliers: AgentEntry['suppliers'] = []) {
  const senders = new Map<SessionId, ComposerSender>()
  const input = { setDraft: vi.fn(), submit: vi.fn() }
  const composer = { setDraft: vi.fn() }
  const draftScope = {}
  const takeAttachments = vi.fn(() => true)
  const echo = { requestId: 'echo' as never, show: vi.fn(), abandon: vi.fn() }
  const beginSubmission = vi.fn((_message: BeginSubmissionInput) => echo)
  const { ctx, conversation, catalog, index } = scopeWith({
    sessions: {
      list: { getSnapshot: () => ({ byId: { [draft]: { cwd: '/work' } } }) },
      binding: () => ({ ctx: draftScope, session: { beginSubmission } }),
      using: (_id: SessionId, _options: unknown, use: (reference: unknown) => unknown) => Promise.resolve(use({ binding: { ctx: {} } })),
    },
    conversation: {
      senders: { set: (id: SessionId, sender?: ComposerSender) => { if (sender) senders.set(id, sender); else senders.delete(id) } },
      input: { for: (scope: unknown) => scope === draftScope ? composer : input }, takeAttachments,
    },
  })
  const sessions = new AgentSessions(ctx, hostId, () => {}, translate, () => ({
    inputs: { prompt: { image: true }, images: { mediaTypes: ['image/png'], maxCount: 1, maxBytes: 10 }, mcp: {}, plugins: [] },
  }) as never, busyEnterOf('steer'))
  const drafts = new AgentDrafts(ctx, hostId, sessions, translate, () => ({ label: 'Fixture', suppliers, defaults: {} }) as AgentEntry, ({ name }) => name)
  const send = async (changes: Partial<ComposerMessage> = {}) => {
    const sender = senders.get(draft)
    if (sender === undefined) throw new Error('The draft is not the agent\'s')
    return sender({ text: 'hello', attachments: [], mode: 'queue', signal: new AbortController().signal, ...changes })
  }
  return { ctx, drafts, sessions, conversation, catalog, index, echo, beginSubmission, senders, input, composer, takeAttachments, send }
}

beforeEach(() => { localStorage.clear() })

it('asks the Host about the key at each send, keeps the draft while there is none and starts once there is', async () => {
  const supplierId = brandString<SupplierId>('relay')
  const { drafts, conversation, send } = setup([{ id: supplierId, label: 'Relay', official: false, status: 'ready', problem: 'key-missing', models: [] }])
  drafts.choose(draft, { ...choice, supplierId })
  conversation.create.mockReturnValueOnce(refused('oa/login-required'))
  expect(await send()).toEqual({ kind: 'error', text: expect.stringContaining('No key is stored') as string, until: 'seen' })
  expect(drafts.choices.getSnapshot().has(draft)).toBe(true)
  conversation.create.mockReturnValueOnce(succeeded(ref))
  expect(await send()).toEqual({ kind: 'success' })
})

it('makes the Session with the first message, shows it in place of the draft and sends from there', async () => {
  const { drafts, sessions, conversation, senders, input, takeAttachments, send } = setup()
  const image = { kind: 'image' as const, id: 'shot' as never, file: new File(['x'], 'shot.png', { type: 'image/png' }), previewUrl: '' }
  const show = vi.fn(() => { expect(sessions.owns(sessionId)).toBe(true); return Promise.resolve() })
  drafts.showStarted(show)
  drafts.choose(draft, choice)
  conversation.create.mockReturnValueOnce(succeeded(ref))
  const file = { kind: 'file' as const, id: 'csv' as never, file: new File(['x'], '表.csv', { type: 'text/csv' }) }
  expect(await send({ attachments: [image, file] })).toEqual({ kind: 'success' })
  expect(takeAttachments).toHaveBeenCalledWith(expect.anything(), [image, file])
  expect(conversation.create.mock.lastCall?.[0]).toMatchObject({ ...choice, hostId, cwd: '/work' })
  expect(show).toHaveBeenCalledWith(draft, sessionId)
  expect(input.setDraft).toHaveBeenCalledWith('hello')
  expect(input.submit).toHaveBeenCalledWith('queue')
  expect(drafts.choices.getSnapshot().size).toBe(0)
  expect(senders.has(draft)).toBe(false)
})

it('empties the composer the message was written in before the tab leaves it, which stores its draft only while it shows', async () => {
  const { drafts, conversation, composer, input, send } = setup()
  const show = vi.fn(() => { expect(composer.setDraft).toHaveBeenCalledTimes(show.mock.calls.length); return Promise.resolve() })
  drafts.showStarted(show)
  drafts.choose(draft, choice)
  conversation.create.mockReturnValueOnce(refused('oa/offline'))
  expect(await send()).toMatchObject({ kind: 'error' })
  expect(composer.setDraft).not.toHaveBeenCalled()
  conversation.create.mockReturnValueOnce(succeeded(ref))
  expect(await send()).toEqual({ kind: 'success' })
  expect(composer.setDraft).toHaveBeenCalledExactlyOnceWith('')
  expect(input.submit.mock.invocationCallOrder[0]).toBeLessThan(composer.setDraft.mock.invocationCallOrder[0] ?? 0)
  // A command that starts the conversation leaves nothing behind either.
  drafts.choose(draft, choice)
  conversation.create.mockReturnValueOnce(succeeded(ref))
  await drafts.say(draft, '/init')
  expect(composer.setDraft).toHaveBeenCalledTimes(2)
})

it('shows the message as it leaves, and takes it out again only once the Session shows it or the start failed', async () => {
  const { drafts, conversation, echo, beginSubmission, input, send } = setup()
  const image = { kind: 'image' as const, id: 'shot' as never, file: new File(['x'], 'shot.png', { type: 'image/png' }), previewUrl: 'blob:shot' }
  drafts.choose(draft, choice)
  for (const settle of [() => refused('oa/offline'), () => succeeded(ref)]) {
    vi.clearAllMocks()
    const made = Promise.withResolvers<unknown>()
    conversation.create.mockReturnValueOnce(made.promise)
    const sending = send({ attachments: [image] })
    expect(beginSubmission.mock.lastCall?.[0]).toMatchObject({
      text: 'hello', attachments: [{ type: 'image', value: { previewUrl: 'blob:shot', name: 'shot.png' } }],
    })
    expect(echo.show).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(conversation.create).toHaveBeenCalledOnce() })
    expect(echo.abandon).not.toHaveBeenCalled()
    made.resolve(await settle())
    await sending
    expect(echo.abandon).toHaveBeenCalledOnce()
  }
  // The Session shows the message itself before its place in the tab is given up.
  expect(input.submit.mock.invocationCallOrder[0]).toBeLessThan(echo.abandon.mock.invocationCallOrder[0]!)
})

it('copies what a blank conversation is to start with, the connection and the earlier conversation included, and tells what is not offered there', async () => {
  const { drafts, sessions } = setup()
  const other = brandString<SessionId>('other')
  const [quick, tone] = [{ configId: 'fast_mode', value: true }, { configId: 'tone', value: 'warm' }]
  const chosen = { ...choice, supplierId: brandString<SupplierId>('relay'), modeId: 'ask', personaId: 'reviewer', config: [quick, tone] }
  const origin = { ref, title: 'Earlier' }
  drafts.choose(draft, chosen)
  drafts.origins.set(draft, origin)
  const offer = vi.spyOn(drafts.offers, 'of')
  offer.mockResolvedValueOnce({ personas: [], options: [
    { id: 'fast_mode', name: 'Fast', description: '', type: 'boolean', currentValue: false },
  ] })
  expect(await drafts.copy(draft, other)).toEqual({ personaId: 'reviewer', config: [tone] })
  expect(sessions.settings.settingsOf(other)).toBe(chosen)
  expect(drafts.origins.current.getSnapshot().get(other)).toBe(origin)
  // Nothing is known of that directory: the agent decides when it starts.
  offer.mockResolvedValueOnce({})
  expect(await drafts.copy(draft, other)).toEqual({})
  // A blank conversation used before is DSH's again when this one is.
  drafts.choose(draft, undefined)
  drafts.origins.set(draft, undefined)
  expect(await drafts.copy(draft, other)).toEqual({})
  expect(sessions.settings.settingsOf(other)).toBeUndefined()
  expect(drafts.origins.current.getSnapshot().size).toBe(0)
  expect(offer).toHaveBeenCalledTimes(2)
})

it('says which switch the directory turned out not to offer, and starts without it only when sent again', async () => {
  const { drafts, conversation, send } = setup()
  const [quick, tone] = [{ configId: 'fast_mode', value: true }, { configId: 'tone', value: 'warm' }]
  const [fastMode, toneOption] = [
    { id: 'fast_mode', name: 'Fast', description: '', type: 'boolean' as const, currentValue: false },
    { id: 'tone', name: 'Tone', description: '', type: 'boolean' as const, currentValue: false },
  ]
  drafts.choose(draft, { ...choice, personaId: 'reviewer', config: [quick, tone] })
  drafts.offers.seen.set('tone', toneOption)
  drafts.offers.current.set(new Map([[draft, { personas: [], options: [fastMode] }]]))
  expect(await send()).toEqual({ kind: 'error', text: expect.stringContaining('“reviewer, Tone” is not offered here') as string })
  expect(conversation.create).not.toHaveBeenCalled()
  expect(drafts.choiceOf(draft)).toEqual({ ...choice, config: [quick] })
  conversation.create.mockReturnValueOnce(succeeded(ref))
  expect(await send()).toEqual({ kind: 'success' })
  expect(conversation.create.mock.lastCall?.[0]).toMatchObject({ config: [quick] })
})

it('has the commands listed again after another agent or connection was chosen, and not for a model or mode', () => {
  const { drafts, sessions } = setup()
  const changed = vi.spyOn(sessions.commands, 'changed')
  const relay = brandString<SupplierId>('relay')
  drafts.choose(draft, choice)
  drafts.choose(draft, { ...choice, modelId: 'large', modeId: 'plan', strengthId: 'low' })
  expect(changed).toHaveBeenCalledTimes(1)
  drafts.choose(draft, { ...choice, supplierId: relay })
  drafts.choose(draft, { ...choice, supplierId: relay, modelId: 'large' })
  expect(changed).toHaveBeenCalledTimes(2)
  drafts.choose(draft, undefined)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('takes a Session over as another operation once the one before is known to have failed, and as the same one otherwise', async () => {
  const { ctx, drafts, sessions, index } = setup()
  const importing = vi.fn<(input: { operationId: string }) => Promise<unknown>>()
  Object.assign(index, { import: importing })
  const continuations = new Continuations({ ctx, hostId, sessions, drafts, translate, agents: createSnapshotStore([]) })
  const found = { agentId: choice.agentId, key: 'k', title: 'Kept', cwd: '/work', updatedAt: 1 }
  const take = () => continuations.takeOver(found)
  importing.mockReturnValueOnce(refused('oa/unknown-result')).mockReturnValueOnce(refused('oa/unsupported')).mockReturnValueOnce(succeeded(ref))
  await expect(take()).rejects.toThrow()
  await expect(take()).rejects.toThrow()
  expect(await take()).toBe(sessionId)
  const [lost, asked, next] = importing.mock.calls.map(([{ operationId }]) => operationId)
  expect(asked).toBe(lost)
  expect(next).not.toBe(asked)
})

it('goes on from a conversation with its own agent, or with the first that can once that one is removed or off', async () => {
  const { ctx, drafts, sessions } = setup()
  const agentIs = (id: string, more: object = {}) => ({ id, availability: 'ready', capabilities: ['carry-in'], ...more })
  const entry = { ref, title: 'Kept', agentId: choice.agentId, actions: ['fork'] }
  vi.spyOn(sessions.entries, 'getSnapshot').mockReturnValue(new Map([[sessionId, entry]]) as never)
  vi.spyOn(sessions.settings, 'settingsOf').mockReturnValue(choice)
  const agents = createSnapshotStore<readonly unknown[]>([agentIs('first', { capabilities: [] }), agentIs('second'), agentIs(choice.agentId)])
  const continuations = new Continuations({ ctx, hostId, sessions, drafts, translate, agents: agents as never })
  continuations.openBlank = () => Promise.resolve(draft)
  await continuations.goOnFrom(sessionId)
  expect(drafts.choiceOf(draft)).toEqual(choice)
  agents.set([agentIs('first', { capabilities: [] }), agentIs('off', { unlisted: true }), agentIs('second')])
  await continuations.goOnFrom(sessionId)
  expect(drafts.choiceOf(draft)).toEqual({ agentId: 'second' })
})

it('looks again for the switches it could not read when the Session is refused, so that the user can take one back', async () => {
  const { drafts, conversation, catalog, send } = setup()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const plan = { id: 'plan_mode', name: 'Plan', description: '', type: 'boolean', currentValue: false }
  const options = vi.fn(() => refused('oa/conflict') as Promise<unknown>)
  Object.assign(catalog, { list: vi.fn(() => succeeded([{ id: choice.agentId, personas: [] }])), options })
  drafts.choose(draft, { ...choice, config: [{ configId: 'plan_mode', value: true }] })
  await drafts.offers.of(draft)
  options.mockReturnValue(succeeded([plan]))
  conversation.create.mockReturnValue(refused('oa/invalid'))
  expect(await send()).toMatchObject({ kind: 'error' })
  await vi.waitFor(() => { expect(drafts.offers.current.getSnapshot().get(draft)?.options).toEqual([plan]) })
})

it('asks for the same Session again after a failure, and for another one after another choice', async () => {
  const { drafts, conversation, input, send } = setup()
  drafts.choose(draft, choice)
  conversation.create.mockReturnValue(refused('oa/timeout'))
  expect(await send()).toEqual({ kind: 'error', text: 'This CLI did not answer in time. Try again later', until: 'seen' })
  await send()
  drafts.choose(draft, { ...choice, modelId: 'large' })
  await send()
  const made = conversation.create.mock.calls.map(([asked]) => asked as { operationId: string; modelId: string })
  const idsOf = (model: string) => new Set(made.filter(({ modelId }) => modelId === model).map(({ operationId }) => operationId))
  expect(idsOf('small').size).toBe(1)
  expect(idsOf('large').size).toBe(1)
  expect(idsOf('large')).not.toEqual(idsOf('small'))
  expect(input.submit).not.toHaveBeenCalled()
})

describe('the Session an unanswered try may have left', () => {
  const left: SessionEntry = {
    ref: { ...ref, id: brandString<OaSessionId>('found') }, agentId: choice.agentId, cwd: '/work', modelId: 'small', title: '', status: 'idle', updatedAt: 0,
    archived: false, unread: false, reachable: true, recovery: 'ready', actions: [],
  }
  const settle = async (listed: readonly Partial<SessionEntry>[], rows: readonly unknown[] = []) => {
    const { drafts, sessions, conversation, index, send } = setup()
    conversation.follow.mockImplementation(async function* () {
      yield { cursor: '1', kind: 'baseline', page: { rows, pending: [], hasEarlier: false, state: { turn: null } } }
    })
    drafts.choose(draft, choice)
    conversation.create.mockReturnValueOnce(refused('oa/timeout')).mockReturnValue(succeeded(ref))
    index.archive.mockReturnValue(succeeded(undefined))
    await send()
    sessions.list.update(listed.map(entry => ({ ...left, updatedAt: Date.now(), ...entry })))
    drafts.choose(draft, { ...choice, modelId: 'large' })
    expect(await send()).toEqual({ kind: 'success' })
    expect(conversation.create).toHaveBeenCalledTimes(2)
    await new Promise(resolve => setTimeout(resolve, 0))
    return index.archive
  }

  it('is put away when it is there and nobody used it', async () => {
    const archive = await settle([{}])
    await vi.waitFor(() => { expect(archive).toHaveBeenCalledExactlyOnceWith(left.ref) })
  })

  it('is left alone when its first message was an image, which gives it no title', async () => {
    const image = { type: 'image', mimeType: 'image/png', uri: 'file:///a.png' }
    const row = { id: 'u', turn: 't', order: 1, item: { kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId: 'm', content: image } } }
    expect(await settle([{}], [row])).not.toHaveBeenCalled()
  })

  it.each<[why: string, listed: readonly Partial<SessionEntry>[]]>([
    ['it was never made', []], ['it has a message', [{ title: 'Used' }]], ['it was used later', [{ updatedAt: Date.now() + 3_600_000 }]],
    ['it is older', [{ updatedAt: 0 }]], ['it is at work', [{ status: 'running' }]], ['two could be it', [{}, { ref: { ...ref, id: brandString<OaSessionId>('another') } }]],
  ])('is left alone when %s', async (_why, listed) => {
    expect(await settle(listed)).not.toHaveBeenCalled()
  })
})

it('forgets what was chosen for conversations no tab holds', () => {
  const { drafts, senders } = setup()
  drafts.choose(draft, choice)
  drafts.keep(new Set([draft]))
  expect(drafts.choices.getSnapshot().size).toBe(1)
  drafts.keep(new Set())
  expect(drafts.choices.getSnapshot().size).toBe(0)
  expect(senders.has(draft)).toBe(false)
  expect(localStorage).toHaveLength(0)
})

it('asks for the same Session after a reload that lost the answer', async () => {
  const before = setup()
  before.drafts.choose(draft, choice)
  before.conversation.create.mockReturnValue(refused('oa/timeout'))
  await before.send()
  const after = setup()
  after.conversation.create.mockReturnValue(succeeded(ref))
  expect(await after.send()).toEqual({ kind: 'success' })
  const operationOf = (call: readonly unknown[] | undefined) => (call?.[0] as { operationId: string }).operationId
  expect(operationOf(after.conversation.create.mock.lastCall)).toBe(operationOf(before.conversation.create.mock.lastCall))
  expect(localStorage).toHaveLength(0)
})

it('sends the first message once when it is pressed again before the Session is there', async () => {
  const { drafts, conversation, input, send } = setup()
  drafts.choose(draft, choice)
  const made = Promise.withResolvers<unknown>()
  conversation.create.mockReturnValueOnce(made.promise)
  const presses = [send(), send()]
  made.resolve(await succeeded(ref))
  expect(await Promise.all(presses)).toEqual([{ kind: 'success' }, { kind: 'success' }])
  expect(conversation.create).toHaveBeenCalledOnce()
  expect(input.submit).toHaveBeenCalledOnce()
})

it('leaves a message taken back meanwhile unsent, and starts the same Session with the next one', async () => {
  const { drafts, conversation, input, send } = setup()
  drafts.choose(draft, choice)
  const made = Promise.withResolvers<unknown>()
  conversation.create.mockReturnValueOnce(made.promise).mockReturnValueOnce(succeeded(ref))
  const leaving = new AbortController()
  const first = send({ signal: leaving.signal })
  leaving.abort()
  const second = send({ text: 'hello again' })
  made.resolve(await succeeded(ref))
  expect(await first).toMatchObject({ kind: 'error' })
  expect(await second).toEqual({ kind: 'success' })
  const [one, other] = conversation.create.mock.calls.map(([asked]) => (asked as { operationId: string }).operationId)
  expect(other).toBe(one)
  expect(input.setDraft.mock.calls).toEqual([['hello again']])
  expect(input.submit).toHaveBeenCalledOnce()
})

it('keeps the choice across a reload, gives the draft back to DSH, and refuses what the agent does not take', async () => {
  setup().drafts.choose(draft, choice)
  const { drafts, conversation, senders, send } = setup()
  expect(drafts.choices.getSnapshot().get(draft)).toEqual(choice)
  const attached = (kind: 'image' | 'file', type: string) => ({ kind, id: 'one' as never, file: new File(['x'], 'one', { type }), previewUrl: '' })
  expect(await send({ attachments: [attached('image', 'image/tiff')] })).toMatchObject({ kind: 'error', text: expect.stringContaining('PNG') as string })
  expect(conversation.create).not.toHaveBeenCalled()
  drafts.choose(draft, undefined)
  expect(senders.has(draft)).toBe(false)
  expect(setup().drafts.choices.getSnapshot().size).toBe(0)
})
