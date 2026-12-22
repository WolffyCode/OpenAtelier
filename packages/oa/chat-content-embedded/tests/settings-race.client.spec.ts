/**
 * The user goes on setting a blank conversation while it is given another directory: with the composer's own registry,
 * what the new conversation has in the end is what they set last. Only the Host is played.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createComposerRegistry } from '@openatelier/chat-composer-model'
import { expect, it, onTestFinished, vi } from 'vitest'
import { carriedSettings } from '../src/client/carried-settings.ts'
import { zh } from '../src/client/composer/locales.ts'

const [from, to] = [brandString<SessionId>('from'), brandString<SessionId>('to')]
const FULL = 'danger-full-access'
const groups = [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }]
const model = { provider: 'p', model: 'm' }
const never = () => () => {}

/** A Session on the Host, which takes every command and tells the outcome after its answer. */
function hostSession(id: SessionId, mode: string) {
  const permissions = createSnapshotStore({ currentValue: mode })
  const faces: Record<string, unknown> = { permissions, plan: createSnapshotStore({ active: false, pending: false }) }
  const nothing = createSnapshotStore(undefined)
  const run = (line: string) => {
    setTimeout(() => { permissions.set({ currentValue: line.replace('/permission ', '') }) }, 1)
    return Promise.resolve({ ok: true, value: { matched: true } })
  }
  const command = vi.fn(run)
  const session = Object.assign(createSnapshotStore({ blank: true, running: false }), {
    command, projections: { faceOf: (key: string) => faces[key] ?? nothing },
  })
  const directory = {
    store: createSnapshotStore({ status: 'ready', current: model, groups, failures: [], error: null }),
    load: () => Promise.resolve(), select: () => Promise.resolve({ ok: true }),
  }
  const binding = { sessionId: id, session, ctx: { effect: vi.fn() } }
  return { binding, directory, command, run, mode: () => permissions.getSnapshot().currentValue }
}

async function setup() {
  const all = { [from]: hostSession(from, FULL), [to]: hostSession(to, 'workspace-write') }
  const [before, after] = [all[from]!, all[to]!]
  const choices = createSnapshotStore<ReadonlyMap<SessionId, unknown>>(new Map())
  const choose = (id: SessionId, choice: unknown) => { choices.set(new Map(choices.getSnapshot()).set(id, choice)) }
  const copyDraft = vi.fn(() => {
    choose(to, choices.getSnapshot().get(from))
    return Promise.resolve({})
  })
  const ctx = {
    agentSessions: {
      agents: createSnapshotStore([]), sessions: createSnapshotStore(new Map()), states: createSnapshotStore(new Map()),
      offers: createSnapshotStore(new Map()), choices, choose, copyDraft,
      draftKey: (id: SessionId) => JSON.stringify(choices.getSnapshot().get(id) ?? null),
      look: () => {}, lookAgain: () => {}, onCommand: never, switchWords: () => undefined,
    },
    sessions: {
      binding: (id: SessionId) => all[id]?.binding, list: createSnapshotStore({ byId: { [to]: { cwd: '/new' } } }),
      using: (id: SessionId, _options: unknown, use: (reference: unknown) => unknown) =>
        Promise.resolve(use({ binding: all[id]?.binding })),
    },
    permissionOptions: { subscribe: never, read: () => [] },
    modelDirectories: { directoryFor: (id: SessionId) => all[id]?.directory },
    conversation: {
      input: { for: () => ({ state: createSnapshotStore({ draft: '', phase: 'plain', attachmentIds: [] }) }) },
      blocks: { storeFor: () => createSnapshotStore(undefined), set: () => {} },
    },
    uiSession: { sessionStatus: createSnapshotStore(new Map()) }, workspaces: { list: createSnapshotStore({ items: [] }) },
    hosts: { local: 'h', list: createSnapshotStore([{ id: 'h', name: 'Host' }]) },
    hostStatus: { of: () => ({ status: createSnapshotStore({ state: 'connected' }) }) },
    remote: { $on: never, permissionPresets: { catalog: () => Promise.resolve({ ok: true, value: {
      defaultPreset: 'workspace-write', options: [FULL, 'workspace-write', 'read-only'].map(value => ({ value, name: value })),
    } }) } },
    on: never,
  }
  const registry = createComposerRegistry(ctx as never)
  onTestFinished(() => { registry.dispose() })
  const composer = registry.open(before.binding as never, 'card')
  // It keeps up with the Host only while something shows it.
  onTestFinished(composer.subscribe(() => {}))
  await vi.waitFor(() => { expect(composer.getSnapshot().modes).toHaveLength(3) })
  return { before, after, choose, choices, copyDraft, composer, settings: carriedSettings(registry, key => zh[key]) }
}

it('ends read-only when Full access is taken back while the new conversation is being given it', async () => {
  const { before, after, composer, settings } = await setup()
  const answer = Promise.withResolvers<undefined>()
  after.command.mockImplementationOnce(async (line) => {
    await answer.promise
    return after.run(line)
  })
  const carried = settings.carry(to, from)
  await vi.waitFor(() => { expect(after.command).toHaveBeenCalledWith('/permission ' + FULL) })
  composer.selectMode('read-only')
  await vi.waitFor(() => { expect(before.mode()).toBe('read-only') })
  answer.resolve(undefined)
  await carried
  expect(after.mode()).toBe('read-only')
  expect(await settings.catchUp(to, from)).toBeUndefined()
  expect(after.command).toHaveBeenCalledTimes(2)
})

it('ends with the mode set last when another agent is asked what the directory offers meanwhile', async () => {
  const { choose, choices, copyDraft, settings } = await setup()
  choose(from, { agentId: 'x', modeId: 'bypass' })
  const [asked, answer] = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  // As it does: the choice is copied first, then the directory is asked.
  copyDraft.mockImplementationOnce(async () => {
    choose(to, choices.getSnapshot().get(from))
    asked.resolve(undefined)
    await answer.promise
    return {}
  })
  const carried = settings.carry(to, from)
  await asked.promise
  choose(from, { agentId: 'x', modeId: 'ask' })
  answer.resolve(undefined)
  await carried
  expect(choices.getSnapshot().get(to)).toEqual({ agentId: 'x', modeId: 'ask' })
})

it('takes along what is set after the new conversation was', async () => {
  const { before, after, composer, settings } = await setup()
  await settings.carry(to, from)
  expect(after.mode()).toBe(FULL)
  composer.selectMode('read-only')
  await vi.waitFor(() => { expect(before.mode()).toBe('read-only') })
  expect(await settings.catchUp(to, from)).toBeUndefined()
  expect(after.mode()).toBe('read-only')
})

it('waits for a mode the Host has not answered, nor told of, before the new conversation is taken as set', async () => {
  const { before, after, composer, settings } = await setup()
  await settings.carry(to, from)
  const answer = Promise.withResolvers<undefined>()
  before.command.mockImplementationOnce(async (line) => {
    await answer.promise
    return before.run(line)
  })
  composer.selectMode('read-only')
  const caughtUp = settings.catchUp(to, from)
  answer.resolve(undefined)
  expect(await caughtUp).toBeUndefined()
  expect(after.mode()).toBe('read-only')
})
