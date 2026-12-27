/** A response is repeatable only for its exact pending request after a fresh directory snapshot. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { agentSnapshot, createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentSnapshotPayload } from '@openatelier/backend-contract'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createPermissionReplies } from '../src/client/permission/replies.ts'

const request = { id: 'request', provider: 'claude', kind: 'tool' as const, name: 'command' }
const agent = agentSnapshot({ id: 'first', pendingPermissions: [request] })
const answer = { behavior: 'allow', selectedActionId: 'mcp_persist_session' } as const

function setup() {
  const fake = createFakeBackend()
  const host = fake.backend.host(fake.hostId)
  const agents = createSnapshotStore<ReadonlyMap<string, AgentSnapshotPayload>>(new Map([[agent.id, agent]]))
  const phase = createSnapshotStore<'loading' | 'stale' | 'ready'>('ready')
  const controller = new AbortController()
  const replies = createPermissionReplies(host, { agents, phase, put: () => {} }, controller.signal)
  const state = () => replies.stateOf(agent.id, request.id)
  const submitted = () => fake.requests('permission.respond').map(call => call.args)
  const submit = () => replies.submit(agent.id, request.id, answer)
  const accept = () => {
    fake.answer('permission.respond', (agentId, requestId, resolution) => ({ agentId, requestId, resolution }))
  }
  onTestFinished(() => { controller.abort() })
  return { fake, phase, agents, replies, state, submit, submitted, accept, controller }
}

it('remembers the original action across a disconnect and submits it once on the next ready snapshot', async () => {
  const { fake, phase, agents, state, submit, submitted, accept } = setup()
  fake.answer('permission.respond', () => new Promise<never>(() => {}))
  const waiting = submit()
  fake.losePaseo()
  phase.set('stale')
  await waiting
  expect(state()).toEqual({ status: 'waiting' })
  expect(agents.getSnapshot().get(agent.id)?.pendingPermissions).toEqual([request])
  accept()
  fake.restorePaseo()
  await submit()
  expect(submitted()).toHaveLength(1)
  phase.set('ready')
  await vi.waitFor(() => { expect(state()).toEqual({ status: 'accepted' }) })
  agents.set(new Map([[agent.id, agent]]))
  expect(submitted()).toEqual([[agent.id, request.id, answer], [agent.id, request.id, answer]])
})

it('discards a reply handled elsewhere, even if a different conversation asks with the same id', async () => {
  const { phase, agents, submitted, submit, state } = setup()
  phase.set('stale')
  await submit()
  agents.set(new Map([['other', { ...agent, id: 'other' }]]))
  phase.set('ready')
  expect(state()).toBeUndefined()
  expect(submitted()).toEqual([])
})

it('waits after a timeout rather than retrying on an unrelated agent change', async () => {
  const { fake, phase, agents, submit, submitted, accept, state } = setup()
  fake.answer('permission.respond', () => { throw createBackendError({ code: 'DAEMON_REQUEST_TIMEOUT', message: 'timeout' }) })
  await submit()
  agents.set(new Map([[agent.id, { ...agent, title: 'New title' }]]))
  expect(state()).toEqual({ status: 'waiting' })
  expect(submitted()).toHaveLength(1)
  accept()
  phase.set('stale')
  phase.set('ready')
  await vi.waitFor(() => { expect(state()?.status).toBe('accepted') })
  expect(submitted()).toHaveLength(2)
})

it('recognizes a snapshot that came back before the old failure reached the caller', async () => {
  const { fake, phase, submit, submitted, accept, state } = setup()
  const first = Promise.withResolvers<never>()
  fake.answer('permission.respond', () => first.promise)
  const waiting = submit()
  phase.set('stale')
  phase.set('ready')
  accept()
  first.reject(createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'lost' }))
  await waiting
  await vi.waitFor(() => { expect(state()?.status).toBe('accepted') })
  expect(submitted()).toHaveLength(2)
})

it('shows only the redacted user-facing error and allows another decision', async () => {
  const { fake, state, submitted, submit, accept } = setup()
  fake.answer('permission.respond', () => {
    throw createBackendError({ message: 'diagnostic', userMessage: 'Refused: token=fixture123' })
  })
  await submit()
  expect(state()).toEqual({ status: 'failed', reason: 'Refused: token=••••' })
  accept()
  await submit()
  expect(submitted()).toHaveLength(2)
})

it('keeps deferred secret text out of observable state and drops it on disposal', async () => {
  const { phase, replies, controller, state, submitted } = setup()
  phase.set('stale')
  await replies.submit(agent.id, request.id, { behavior: 'allow', updatedInput: { answers: { value: 'private' } } })
  expect(state()).toEqual({ status: 'waiting' })
  controller.abort()
  phase.set('ready')
  expect(state()).toBeUndefined()
  expect(submitted()).toEqual([])
})
