import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostBackend, HostId } from '@openatelier/backend-contract'
import { expect, it, vi } from 'vitest'
import { prepareFork } from '../src/client/rewind/fork.ts'

const cursor = { epoch: 'e', anchorSeq: 4, seq: 9 }
const reply = { kind: 'completed', messageId: 'reply', cursor, next: { epoch: 'e', anchorSeq: 10 } } as const
const agent = {
  id: 'agent', provider: 'first', cwd: 'project', model: 'current', currentModeId: null,
  options: { fast_mode: true }, runtimeInfo: { provider: 'first', sessionId: 'session', model: 'previous', modeId: 'ask', thinkingOptionId: 'high' },
}
const attachment = { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', text: 'History' } as const
const payload = {
  requestId: 'request', agentId: agent.id, itemCount: 6, boundaryMessageId: 'resolved',
  boundaryCursor: { epoch: 'e', seq: 9 }, attachment, error: null,
}

function setup() {
  const forkContext = vi.fn<HostBackend['chat']['forkContext']>().mockResolvedValue(payload)
  const input = {
    hostId: brandString<HostId>('host'), agent, draftId: 'draft', reply, chat: { forkContext },
    features: { agentForkContext: true, agentForkContextCursor: true },
  }
  return { input, forkContext }
}

it('forks through the last update of the reply and attaches exactly the returned history to the new draft', async () => {
  const { input, forkContext } = setup()
  const result = await prepareFork(input)
  expect(forkContext).toHaveBeenCalledExactlyOnceWith('agent', { boundaryCursor: { epoch: 'e', seq: 9 }, boundaryMessageId: 'reply' })
  expect(result).toEqual({
    kind: 'ready', draftId: 'draft',
    setup: { provider: 'first', cwd: 'project', model: 'current', modeId: 'ask', thinkingOptionId: 'high', providerOptions: { fast_mode: true } },
    attachments: [{
      kind: 'chat_history', id: 'chat_history:draft', attachment,
      source: { hostId: 'host', agentId: 'agent', boundaryMessageId: 'resolved', boundaryCursor: payload.boundaryCursor, itemCount: 6 },
    }],
  })
  if (result.kind !== 'ready') throw new Error('Expected draft')
  expect(result.attachments[0].attachment).toBe(attachment)
  expect(result.setup.providerOptions).not.toBe(agent.options)
})

it('takes an in-flight reply immediately without an end cursor or a message id', async () => {
  const { input, forkContext } = setup()
  const draft = prepareFork({ ...input, reply: { kind: 'running' } })
  expect(forkContext).toHaveBeenCalledExactlyOnceWith('agent')
  expect(await draft).toMatchObject({ kind: 'ready' })
})

it('uses a native message id when cursor support is absent and a cursor for a reply with no id', async () => {
  const { input, forkContext } = setup()
  await prepareFork({ ...input, features: { agentForkContext: true, agentForkContextCursor: false } })
  expect(forkContext).toHaveBeenLastCalledWith('agent', { boundaryMessageId: 'reply' })
  await prepareFork({ ...input, reply: { kind: 'completed', cursor } })
  expect(forkContext).toHaveBeenLastCalledWith('agent', { boundaryCursor: { epoch: 'e', seq: 9 } })
})

it('never widens a completed turn with an unsafe or missing boundary to the whole conversation', async () => {
  const { input, forkContext } = setup()
  for (const next of [{ epoch: 'new', anchorSeq: 10 }, { epoch: 'e', anchorSeq: 9 }]) {
    expect(await prepareFork({ ...input, reply: { ...reply, next } })).toEqual({ kind: 'no-boundary' })
  }
  expect(await prepareFork({ ...input, reply: { kind: 'completed' } })).toEqual({ kind: 'no-boundary' })
  expect(forkContext).not.toHaveBeenCalled()
})

it('uses the chosen destination settings without inheriting source permissions, options or effort', async () => {
  const { input } = setup()
  const result = await prepareFork({ ...input, destination: { provider: 'second', model: 'other', providerOptions: { plan_mode: true } } })
  expect(result).toMatchObject({ kind: 'ready', attachments: [{ attachment }] })
  if (result.kind !== 'ready') throw new Error('Expected draft')
  expect(result.setup).toEqual({ provider: 'second', cwd: 'project', model: 'other', modeId: null, thinkingOptionId: null, providerOptions: { plan_mode: true } })
})

it('does not create a partial draft on unsupported or read-only hosts, missing history or a lost connection', async () => {
  const { input, forkContext } = setup()
  expect(await prepareFork({ ...input, features: { agentForkContext: false } })).toEqual({ kind: 'unavailable' })
  expect(await prepareFork({ ...input, readOnly: true })).toEqual({ kind: 'unavailable' })
  expect(await prepareFork({ ...input, chat: null })).toEqual({ kind: 'disconnected' })
  expect(forkContext).not.toHaveBeenCalled()
  forkContext.mockResolvedValueOnce({ ...payload, attachment: null })
  expect(await prepareFork(input)).toEqual({ kind: 'missing-history' })
  const error = new Error('connection lost')
  forkContext.mockRejectedValueOnce(error)
  await expect(prepareFork(input)).rejects.toBe(error)
})
