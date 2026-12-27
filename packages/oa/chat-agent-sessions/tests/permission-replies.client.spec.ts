/** A lost response never authorizes a second action, even when the host reuses the id and input. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { agentSnapshot, createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentPermissionRequest, AgentSnapshotPayload } from '@openatelier/backend-contract'
import { expect, it, onTestFinished, vi } from 'vitest'
import { buttonLocales } from '../src/client/permission/button-locales.ts'
import { approvalButtons } from '../src/client/permission/labels.ts'
import { parseQuestionForm, questionResponse } from '../src/client/permission/questions.ts'
import { createPermissionReplies } from '../src/client/permission/replies.ts'

const request: AgentPermissionRequest = {
  id: 'permission-command', provider: 'codex', kind: 'tool', name: 'CodexBash', detail: { type: 'shell', command: 'echo hello' },
  actions: [
    { id: 'mcp_persist_always', label: 'Always', behavior: 'allow', variant: 'primary' },
    { id: 'accept', label: 'Once', behavior: 'allow' },
  ],
}
const retry = { ...request, description: 'Retry without the sandbox?' }
const answer = { behavior: 'allow', selectedActionId: 'mcp_persist_always' } as const
const timeout = createBackendError({ code: 'DAEMON_REQUEST_TIMEOUT', message: 'timeout' })

function setup(initial = request) {
  const fake = createFakeBackend()
  const host = fake.backend.host(fake.hostId)
  const agents = createSnapshotStore<ReadonlyMap<string, AgentSnapshotPayload>>(new Map())
  const replace = (...pendingPermissions: AgentPermissionRequest[]) => {
    agents.set(new Map([['a', agentSnapshot({ id: 'a', pendingPermissions })]]))
  }
  replace(initial)
  const phase = createSnapshotStore<'loading' | 'stale' | 'ready'>('ready')
  const controller = new AbortController()
  const replies = createPermissionReplies(host, { agents, phase, put: () => {} }, controller.signal)
  const state = () => replies.stateOf('a', initial.id)
  const submitted = () => fake.requests('permission.respond').map(call => call.args)
  const submit = () => replies.submit('a', initial, answer)
  const accept = () => {
    fake.answer('permission.respond', (agentId, requestId, resolution) => ({ agentId, requestId, resolution }))
  }
  onTestFinished(() => { controller.abort() })
  return { fake, phase, replace, replies, state, submit, submitted, accept, controller }
}

it.each([['different', retry], ['identical', { ...request }]] as const)(
  'does not replay approval after reconnecting to a second %s request with the same id', async (_, second) => {
    const { fake, phase, replace, state, submit, submitted, accept, replies } = setup()
    fake.answer('permission.respond', () => new Promise<never>(() => {}))
    const waiting = submit()
    fake.losePaseo()
    phase.set('stale')
    await waiting
    expect(state()).toEqual({ status: 'waiting' })
    await submit()
    accept()
    fake.restorePaseo()
    replace(second)
    phase.set('ready')
    expect(submitted()).toHaveLength(1)
    if (second.description) expect(state()).toBeUndefined()
    else expect(state()).toMatchObject({ status: 'retry', notice: { kind: 'unconfirmed' }, resetToOnce: true })
    await replies.submit('a', second, { behavior: 'deny' })
    expect(submitted()).toEqual([['a', request.id, answer], ['a', request.id, { behavior: 'deny' }]])
  },
)

it('rejects the stale card and accepts the changed request after a confirmed response', async () => {
  const { replace, state, submit, submitted, accept, replies } = setup()
  accept()
  await submit()
  expect(state()?.status).toBe('accepted')
  replace(retry)
  expect(state()).toBeUndefined()
  await submit()
  expect(submitted()).toHaveLength(1)
  await replies.submit('a', retry, { behavior: 'deny' })
  expect(submitted()).toHaveLength(2)
})

it('reopens immediately after a live timeout, resets the grant, and clears only the separate notice on input', async () => {
  const { fake, state, submitted, submit, replies } = setup()
  fake.answer('permission.respond', () => { throw timeout })
  await submit()
  const reopened = state()
  expect(reopened).not.toHaveProperty('caution')
  expect(reopened).toMatchObject({ status: 'retry', resetToOnce: true, notice: { kind: 'unconfirmed' } })
  expect(approvalButtons(request, buttonLocales.zh, reopened?.status === 'retry' && reopened.resetToOnce).choices[0])
    .toMatchObject({ id: 'accept', isPreselected: true })
  replies.interact('a', request.id)
  expect(state()).toMatchObject({ notice: null })
  await submit()
  expect(submitted()).toHaveLength(2)
  expect(state()).toMatchObject({ notice: { kind: 'unconfirmed' } })
})

it('returns to the first question with only non-secret draft fields and flags lost secret inputs', async () => {
  const input = { questions: [
    { header: 'A', question: 'Pick', options: [{ label: 'A' }] },
    { header: 'B', question: 'Text', options: [] },
    { header: 'C', question: 'Private', options: [], isSecret: true },
  ] }
  const form = { ...request, kind: 'question' as const, input }
  const { fake, state, replies, controller, submitted } = setup(form)
  fake.answer('permission.respond', () => { throw timeout })
  const drafts = [{ id: '1', selected: ['A'] }, { id: '2', selected: [], custom: 'text' }, { id: '3', selected: [], custom: 'private value' }]
  const response = questionResponse(parseQuestionForm(input), drafts, 'submit')!
  await replies.submit('a', form, response, drafts)
  expect(state()).toEqual({
    status: 'retry', notice: { kind: 'unconfirmed' }, firstQuestion: 0, resetToOnce: false,
    restore: { answers: drafts.slice(0, 2), omittedSecretIds: ['3'] },
  })
  replies.interact('a', form.id)
  expect(state()).toMatchObject({ notice: null, restore: { answers: drafts.slice(0, 2) } })
  controller.abort()
  expect(state()).toBeUndefined()
  expect(submitted()).toHaveLength(1)
})

it('does not revive a request answered elsewhere or retain its decision across an early reconnect', async () => {
  const { fake, phase, replace, submit, submitted, state } = setup()
  const failure = Promise.withResolvers<never>()
  fake.answer('permission.respond', () => failure.promise)
  const waiting = submit()
  phase.set('stale')
  replace()
  phase.set('ready')
  failure.reject(timeout)
  await waiting
  expect(state()).toBeUndefined()
  expect(submitted()).toHaveLength(1)
})

it('shows only the redacted reason on a definite failure, without a delivery warning or console output', async () => {
  const { fake, state, submit } = setup()
  const log = vi.spyOn(console, 'error')
  onTestFinished(() => { log.mockRestore() })
  fake.answer('permission.respond', () => {
    throw createBackendError({ message: 'diagnostic', userMessage: 'Refused: token=fixture123' })
  })
  await submit()
  expect(state()).toMatchObject({ status: 'retry', notice: { kind: 'rejected', reason: 'Refused: token=••••' } })
  expect(log).not.toHaveBeenCalled()
})
