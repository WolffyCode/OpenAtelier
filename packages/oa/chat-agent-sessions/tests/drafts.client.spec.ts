// @vitest-environment jsdom
/** A blank conversation started by an agent: chosen, made with the first message, shown, and written to. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ComposerMessage, ComposerSender } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentId } from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, vi } from 'vitest'
import { AgentDrafts } from '../src/client/directory/drafts.ts'
import { AgentSessions } from '../src/client/source.ts'
import { hostId, ref, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.ts'

const draft = brandString<SessionId>('draft')
const choice = { agentId: brandString<AgentId>('agent'), modelId: 'small' }

function setup() {
  const senders = new Map<SessionId, ComposerSender>()
  const input = { setDraft: vi.fn(), submit: vi.fn() }
  const { ctx, conversation } = scopeWith({
    sessions: {
      list: { getSnapshot: () => ({ byId: { [draft]: { cwd: '/work' } } }) },
      using: (_id: SessionId, _options: unknown, use: (reference: unknown) => unknown) => Promise.resolve(use({ binding: { ctx: {} } })),
    },
    conversation: {
      senders: { set: (id: SessionId, sender?: ComposerSender) => { if (sender) senders.set(id, sender); else senders.delete(id) } },
      input: { for: () => input },
    },
  })
  const sessions = new AgentSessions(ctx, hostId, () => {}, translate)
  const drafts = new AgentDrafts(ctx, hostId, sessions, translate)
  const send = (changes: Partial<ComposerMessage> = {}) => {
    const sender = senders.get(draft)
    if (sender === undefined) throw new Error('The draft is not the agent\'s')
    return sender({ text: 'hello', attachmentIds: [], mode: 'queue', signal: new AbortController().signal, ...changes })
  }
  return { drafts, sessions, conversation, senders, input, send }
}

beforeEach(() => { localStorage.clear() })

it('makes the Session with the first message, shows it in place of the draft and sends from there', async () => {
  const { drafts, sessions, conversation, senders, input, send } = setup()
  const show = vi.fn(() => { expect(sessions.owns(sessionId)).toBe(true); return Promise.resolve() })
  drafts.showStarted(show)
  drafts.choose(draft, choice)
  conversation.create.mockReturnValueOnce(succeeded(ref))
  expect(await send()).toEqual({ kind: 'success' })
  expect(conversation.create.mock.lastCall?.[0]).toMatchObject({ ...choice, hostId, cwd: '/work' })
  expect(show).toHaveBeenCalledWith(draft, sessionId)
  expect(input.setDraft).toHaveBeenCalledWith('hello')
  expect(input.submit).toHaveBeenCalledWith('queue')
  expect(drafts.choices.getSnapshot().size).toBe(0)
  expect(senders.has(draft)).toBe(false)
})

it('asks for the same Session again after a failure, and for another one after another choice', async () => {
  const { drafts, conversation, input, send } = setup()
  drafts.choose(draft, choice)
  conversation.create.mockReturnValue(refused('oa/timeout'))
  expect(await send()).toEqual({ kind: 'error', text: 'This CLI did not answer in time. Try again later' })
  await send()
  drafts.choose(draft, { ...choice, modelId: 'large' })
  await send()
  const [first, second, third] = conversation.create.mock.calls.map(([made]) => (made as { operationId: string }).operationId)
  expect(second).toBe(first)
  expect(third).not.toBe(first)
  expect(input.submit).not.toHaveBeenCalled()
})

it('keeps the choice across a reload, gives the draft back to DSH, and refuses attachments', async () => {
  setup().drafts.choose(draft, choice)
  const { drafts, conversation, senders, send } = setup()
  expect(drafts.choices.getSnapshot().get(draft)).toEqual(choice)
  expect(await send({ attachmentIds: ['file' as never] })).toEqual({ kind: 'error', text: 'Conversations with this CLI do not take attachments yet' })
  expect(conversation.create).not.toHaveBeenCalled()
  drafts.choose(draft, undefined)
  expect(senders.has(draft)).toBe(false)
  expect(setup().drafts.choices.getSnapshot().size).toBe(0)
})
