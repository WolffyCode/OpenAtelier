/** Sessions of another owner in the catalog, opened and driven through that owner. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import type { CommandExecution, CommandId } from '@deepseek-ai/dsh-commands/types'
import { ok } from '@deepseek-ai/dsh-remote-mock'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { expect, vi } from 'vitest'
import { ClientSessions } from '../src/client/sessions/service.ts'
import type { SessionSource } from '../src/client/sessions/sources.ts'
import type { SessionFollowFrame, SessionSummary } from '../src/types.ts'
import { sessionWorld } from './remote/session.client.ts'

const API_ROSTER = webApp.closure(['@deepseek-ai/dsh-api-gateway'])
const own = 'own' as SessionId
const other = 'other' as SessionId
const row = (sessionId: SessionId, running = false): SessionSummary =>
  ({ sessionId, agentAvailable: true, updatedAt: 1, running, blank: false })

function source() {
  const rows = createSnapshotStore<readonly SessionSummary[]>([row(other)])
  const opening: SessionFollowFrame = {
    type: 'snapshot', cursor: 0, hasMore: false,
    records: [{ type: 'event', event: { type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } } }],
    header: { version: 1, id: other, createdAt: 1, isSeeded: false },
    projections: { asOfSeq: 0, values: {} }, assistantStream: { revision: 0 },
  }
  const refused = () => Promise.resolve({ ok: false as const, error: new RemoteError('gateway/internal', 'not offered', {}) })
  const calls = {
    async *follow(_request: unknown, signal?: AbortSignal) {
      yield opening
      await new Promise<void>((resolve) => { signal?.addEventListener('abort', () => { resolve() }) })
    },
    page: vi.fn(refused), attachment: vi.fn(refused), updateQueue: vi.fn(refused),
    rename: vi.fn(refused), projections: vi.fn(refused),
    prompt: vi.fn(() => Promise.resolve(ok({ accepted: true as const }))),
    cancel: vi.fn(() => Promise.resolve(ok({ accepted: true as const }))),
  }
  const execution: CommandExecution = { commandId: brandString<CommandId>('command'), result: { kind: 'success' } }
  const commands = { list: vi.fn(() => Promise.resolve(ok([]))), execute: vi.fn(() => Promise.resolve(ok(execution))) }
  const session = { owns: (id: SessionId) => id === other, rows, session: calls, commands } satisfies SessionSource
  return { rows, calls, commands, session }
}

const it = createClientTest({ roster: API_ROSTER }).extend<{ service: ClientSessions }>({
  service: async ({ mock, start }, use) => {
    mock.load(sessionWorld)
    const client = await start()
    const ctx = new Context()
    mock.remote.session.list.mockResolvedValue(ok({ items: [row(own)] }))
    await use(new ClientSessions(ctx, client.ctx.remote))
    await ctx.fiber.dispose()
  },
})

it('keeps the rows of a source through a Host refresh, follows them and drops them with the source', async ({ service }) => {
  const added = source()
  const remove = service.register(added.session)
  await service.refresh()
  await vi.waitFor(() => { expect(service.list.getSnapshot().ids.toSorted()).toEqual([other, own]) })
  added.rows.set([row(other, true)])
  await vi.waitFor(() => { expect(service.list.getSnapshot().byId[other]?.running).toBe(true) })
  remove()
  await vi.waitFor(() => { expect(service.list.getSnapshot().ids).toEqual([own]) })
})

it('moves a row out from under its parent, and under another, when its source says so', async ({ service }) => {
  const added = source()
  const childOf = (parentSessionId: SessionId): SessionSummary => ({ ...row(other), origin: 'subagent', parentSessionId })
  added.rows.set([childOf(own)])
  service.register(added.session)
  await service.refresh()
  await vi.waitFor(() => { expect(service.list.getSnapshot().byId[other]).toMatchObject({ origin: 'subagent', parentId: own }) })
  added.rows.set([row(other)])
  await vi.waitFor(() => { expect(service.list.getSnapshot().byId[other]).not.toHaveProperty('parentId') })
  expect(service.list.getSnapshot().byId[other]).not.toHaveProperty('origin')
  added.rows.set([childOf('third' as SessionId)])
  await vi.waitFor(() => { expect(service.list.getSnapshot().byId[other]?.parentId).toBe('third') })
})

it('opens an owned Session through its source and sends every call for it there', async ({ service, mock }) => {
  const added = source()
  service.register(added.session)
  const reference = service.retain(other, { source: 'controllerOperation' })
  const { session, eventSource } = await reference.ready
  expect(eventSource.getSnapshot().entries.map(entry => entry.event.type)).toEqual(['turn/start'])
  expect(await session.prompt([{ type: 'text', text: 'go' }], 'queue')).toMatchObject({ ok: true })
  expect(await session.cancel()).toMatchObject({ ok: true })
  expect(await session.command('/help')).toEqual({ ok: true, value: { matched: true } })
  expect(added.calls.prompt).toHaveBeenCalledOnce()
  expect(added.calls.cancel).toHaveBeenCalledOnce()
  expect(added.commands.execute).toHaveBeenCalledOnce()
  expect(mock.remote.session.prompt).not.toHaveBeenCalled()
  reference.release()
})

it('leaves the Host the calls for its own Sessions', async ({ service, mock }) => {
  const added = source()
  service.register(added.session)
  await service.refresh()
  await vi.waitFor(() => { expect(service.list.getSnapshot().ids).toContain(own) })
  const reference = service.retain(own, { source: 'controllerOperation', connection: false })
  await reference.binding.session.cancel()
  expect(mock.remote.session.cancel).toHaveBeenCalledOnce()
  expect(added.calls.cancel).not.toHaveBeenCalled()
  reference.release()
})

it('has a source answer for the commands of a Session it only offers them to', ({ service }) => {
  const added = source()
  const remove = service.register({ ...added.session, offersCommands: id => id === own })
  expect(service.commandsOf(own)).toBe(added.commands)
  expect(service.commandsOf(other)).toBe(added.commands)
  expect(service.commandsOf('third' as SessionId)).toBeUndefined()
  remove()
  expect(service.commandsOf(own)).toBeUndefined()
})

it('names the Sessions with a command not answered yet, whoever sent it, until the last one is', async ({ service }) => {
  const added = source()
  service.register(added.session)
  const answers = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()] as const
  for (const answer of answers) added.commands.execute.mockImplementationOnce(() => answer.promise.then(() => ok(undefined as never)))
  const reference = service.retain(other, { source: 'controllerOperation', connection: false })
  const first = reference.binding.session.command('/plan')
  const second = service.execute(other, '/plan off', [])
  expect([...service.commandsRunning.getSnapshot()]).toEqual([other])
  answers[0].resolve(undefined)
  await first
  expect([...service.commandsRunning.getSnapshot()]).toEqual([other])
  answers[1].resolve(undefined)
  await second
  expect(service.commandsRunning.getSnapshot().size).toBe(0)
  added.commands.execute.mockRejectedValueOnce(new Error('offline'))
  const lost = service.execute(other, '/plan', [])
  expect([...service.commandsRunning.getSnapshot()]).toEqual([other])
  await expect(lost).rejects.toThrow('offline')
  expect(service.commandsRunning.getSnapshot().size).toBe(0)
  reference.release()
})

it('resolves reference providers for owned Sessions and local drafts until registration ends', async ({ service }) => {
  const { session } = source()
  const references = { list: vi.fn(), write: vi.fn() }
  const draft = brandString<SessionId>('draft')
  const remove = service.register({ ...session, references, offersCommands: id => id === draft })
  expect(service.referencesOf(other)).toBe(references)
  expect(service.referencesOf(draft)).toBe(references)
  expect(service.referencesOf(own)).toBeUndefined()
  remove()
  expect(service.referencesOf(draft)).toBeUndefined()
  expect(service.referencesOf(other)).toBeUndefined()
})
