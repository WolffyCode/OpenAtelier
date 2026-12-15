// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { apply as conversation, inject as conversationInject } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { apply as embedded, inject as embeddedInject } from '@openatelier/chat-content-embedded/client'
import { SlotTestRuntime, syncedConfig, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceNavigationOwner } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { CardId } from '@openatelier/canvas/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { apply, inject } from '../src/client/index.ts'
import { CHAT_KIND } from '../src/contract.ts'
import { FakeCanvas } from './support/fake-canvas.client.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const workspaceId = brandString<WorkspaceId>('中文 目录')
const state = (id: string) => ({ target: { type: 'session' as const, session: toOaSessionId(sid(id)) } })

async function bench(timeout = 3000) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('en')
  ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const canvas = new FakeCanvas(runtime)
  await canvas.declare()
  let owner!: WorkspaceNavigationOwner
  const connect = vi.fn(async () => sid('a'))
  const unarchive = vi.fn(async () => {})
  ctx.provide('uiWorkspace', {
    registerNavigationOwner: (value: WorkspaceNavigationOwner) => {
      owner = value
      return () => {}
    },
    defaultWorkspace: () => workspaceId, connectWorkspace: connect, unarchiveSession: unarchive,
  } as never)
  ctx.provide('contextMenus', { register: () => () => {} } as never)
  ctx.provide('hosts', { local: brandString<HostId>('local') } as never)
  for (const id of ['a', 'b', 'child']) await runtime.sessions.add({ id, summary: { displayTitle: 'Chat ' + id } })
  const plugin = await runtime.mount({ apply, inject }, syncedConfig({ contentResolveTimeoutMs: timeout }))
  const first = async () => {
    const result = await canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state: state('a') }, userInitiated: true })
    if (result.status !== 'opened') throw new Error('Expected an open chat')
    return result
  }
  const count = (id: string) => runtime.sessions.retainInfo(sid(id)).getSnapshot().referenceCount
  return { runtime, canvas, first, count, owner, connect, unarchive, plugin, service: ctx.chatComponent }
}

describe('conversation card', () => {
  it.each([false, true])('preserves the same draft binding across publication after return (%s)', async (late) => {
    const { owner, canvas, runtime, count } = await bench()
    canvas.publishAfterReturn = late
    const drafts = new WeakMap<object, string>()
    const counts: number[] = []
    const retention = runtime.sessions.retainInfo(sid('a'))
    const stop = retention.subscribe(() => counts.push(count('a')))
    try {
      const id = await owner.create({
        cause: 'new', workspaceId, create: async () => sid('a'),
        prepare: id => drafts.set(runtime.sessions.binding(id)!, '中文 草稿'),
      })
      expect(id).toBe('a')
      expect(canvas.components.getSnapshot()).toHaveLength(late ? 0 : 1)
      expect(count('a')).toBe(1)
      canvas.publish()
      expect(count('a')).toBe(1)
      expect(drafts.get(runtime.sessions.binding('a')!)).toBe('中文 草稿')
      expect(counts).not.toContain(0)
    } finally {
      stop()
    }
  })

  it('excludes a reserved blank before its component appears and releases unpublished references on unload', async () => {
    const { owner, canvas, count, plugin } = await bench()
    canvas.publishAfterReturn = true
    const create = vi.fn(async (excluded: readonly SessionId[]) => excluded.includes(sid('a')) ? sid('b') : sid('a'))
    const start = () => owner.create({ cause: 'new', workspaceId, create })
    await expect(start()).resolves.toBe('a')
    await expect(start()).resolves.toBe('b')
    expect(create).toHaveBeenLastCalledWith([sid('a')])
    expect(count('a')).toBe(1)
    await plugin.dispose()
    expect([count('a'), count('b')]).toEqual([0, 0])
  })

  it.each(['cancelled', 'rejected', 'empty-card', 'throw'])('releases a prepared reference on %s', async (outcome) => {
    const { canvas, owner, count } = await bench()
    const error = new Error('placement failed')
    vi.spyOn(canvas, 'createCard').mockImplementationOnce(async ({ first }) => {
      if (first?.mode !== 'init') throw new Error('Expected deferred initialization')
      await first.init(new AbortController().signal)
      expect(count('a')).toBe(1)
      if (outcome === 'throw') throw error
      if (outcome === 'rejected') return { status: 'rejected', reason: 'invalid-target' }
      if (outcome === 'empty-card') return { status: 'empty-card', cardId: brandString<CardId>('empty') }
      return { status: 'cancelled' }
    })
    const opening = owner.create({ cause: 'fork', create: async () => sid('a') })
    if (outcome === 'throw') await expect(opening).rejects.toBe(error)
    else await expect(opening).resolves.toBeUndefined()
    expect(count('a')).toBe(0)
  })

  it('serializes creation, prepares only retained drafts and excludes closed cards', async () => {
    const { canvas, count, owner, service } = await bench()
    const create = vi.fn(async (exclude: readonly SessionId[]) => exclude.includes(sid('a')) ? sid('b') : sid('a'))
    const prepare = vi.fn((id: SessionId) => { expect(count(id)).toBe(1) })
    const start = () => owner.create({ cause: 'new', workspaceId, create, prepare })
    await expect(Promise.all([start(), start()])).resolves.toEqual(['a', 'b'])
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(canvas.cards.getSnapshot()).toHaveLength(2)
    await canvas.close(canvas.cards.getSnapshot()[0]!.id)
    expect(count('a')).toBe(0)
    expect(count('b')).toBe(1)
    expect([...service.sessionsOnCanvas.getSnapshot()]).toEqual(['a', 'b'])
    await canvas.close(canvas.components.getSnapshot()[1]!.id)
    expect(count('b')).toBe(0)
    expect([...service.sessionsOnCanvas.getSnapshot()]).toEqual(['a'])
  })

  it('cancels a pending creation without reviving its target', async () => {
    const { owner, canvas, count } = await bench()
    const late = Promise.withResolvers<SessionId>()
    const result = owner.create({ cause: 'new', workspaceId, create: () => late.promise })
    const placeholder = canvas.cards.getSnapshot()[0]!
    await canvas.close(placeholder.id)
    late.resolve(sid('a'))
    await expect(result).resolves.toBeUndefined()
    expect(canvas.components.getSnapshot()).toEqual([])
    expect(count('a')).toBe(0)
  })

  it('observes the archived catalog, restores through Workspace and marks a missing target', async () => {
    const { canvas, runtime, first, unarchive } = await bench()
    const { componentId, cardId } = await first()
    const ref = { id: componentId, cardId, hostId: undefined, state: state('a') }
    const availability = canvas.type.availability!(ref)
    expect(availability.getSnapshot().kind).toBe('ok')
    await runtime.workspaces.update((draft) => { draft.archivedSessionIds = [sid('a')] })
    const result = availability.getSnapshot()
    if (result.kind !== 'archived') throw new Error('Missing archive action')
    await result.restore()
    expect(unarchive).toHaveBeenCalledExactlyOnceWith(sid('a'))
    expect(canvas.type.availability!({ ...ref, state: state('gone') }).getSnapshot().kind).toBe('missing')
  })

  it('releases a failed draft and removes the placeholder without changing the error', async () => {
    const { canvas, count, owner } = await bench()
    const reason = new Error('draft refused')
    await expect(owner.create({
      cause: 'new', workspaceId, create: async () => sid('a'), prepare: () => { throw reason },
    })).rejects.toBe(reason)
    expect(count('a')).toBe(0)
    expect(canvas.cards.getSnapshot()).toHaveLength(0)
  })

  it('round-trips a child, excludes routing from identity and preserves absent target data', async () => {
    const { canvas, owner } = await bench()
    owner.open({ parentSessionId: sid('a'), childSessionId: sid('child'), mode: 'continuable' })
    await waitFor(() => expect(canvas.components.getSnapshot()).toHaveLength(1))
    const { type } = canvas
    const saved = JSON.stringify(canvas.components.getSnapshot()[0]!.state)
    expect(saved).not.toMatch(/dsh-resource:|handle/)
    const parsed = type.state.parse(JSON.parse(saved))
    expect(parsed.target).toMatchObject({ session: 'child', parent: 'a' })
    expect(type.identity!(parsed)).toBe(type.identity!(state('child')))
    expect(type.state.safeParse({ target: { type: 'session', session: 12 } }).success).toBe(false)
    const missing = { target: { type: 'not-installed', path: '中文 目录' } }
    expect(type.state.parse(missing)).toEqual(missing)
    const component = canvas.components.getSnapshot()[0]!
    const ref = { ...component, state: type.state.parse(missing) }
    expect(type.availability!(ref).getSnapshot().kind).toBe('needs-plugin')
    expect(type.accepts!['openatelier.core/conversation']!(ref.state, undefined)).toBeUndefined()
    expect(type.title!({ ...component, state: parsed }).getSnapshot()).toBe('Chat child')
  })

  it('accepts an extension target only while its schema and identity are registered', async () => {
    const { canvas, service } = await bench()
    const value = { target: { type: 'test-demo', value: 'a' } }
    const stop = service.registerTargetType({
      type: 'test-demo', schema: z.object({ type: z.literal('test-demo'), value: z.string() }),
      identity: (target: { value: string }) => target.value, pluginLabel: () => 'Demo',
    } as never)
    const parsed = canvas.type.state.parse(JSON.parse(JSON.stringify(value)))
    expect(canvas.type.identity!(parsed)).not.toBe(canvas.type.identity!(state('a')))
    expect(canvas.type.accepts!['openatelier.core/conversation']!(parsed, undefined)).toEqual(value)
    stop()
    expect(canvas.type.accepts!['openatelier.core/conversation']!(parsed, undefined)).toBeUndefined()
  })

  it.each(['Cancel', 'New session'])('completes the creation slot with %s', async (button) => {
    const { canvas, count } = await bench()
    const opened = canvas.createCard({ first: { kind: CHAT_KIND, mode: 'create' }, userInitiated: true })
    fireEvent.click(screen.getByRole('button', { name: button }))
    await expect(opened).resolves.toMatchObject({ status: button === 'Cancel' ? 'cancelled' : 'opened' })
    expect(canvas.cards.getSnapshot()).toHaveLength(button === 'Cancel' ? 0 : 1)
    expect(count('a')).toBe(button === 'Cancel' ? 0 : 1)
  })
})

function Probe({ useChatContentInfo }: PropsRuntime<'oa.chat.content'>) {
  const info = useChatContentInfo()
  return <button onClick={() => info.replaceTarget(state('b').target)}>{JSON.stringify(info.target)}</button>
}

describe('content ownership', () => {
  it('keeps the draft on tab switches and acquires the replacement before releasing the previous target', async () => {
    const { canvas, first, count, runtime, service } = await bench()
    const { componentId } = await first()
    service.registerContentProvider({ id: 'probe', resolve: async () => 'mine' })
    runtime.slots.register({ name: 'oa.chat.content', key: 'probe' }, Probe)
    canvas.mountBody(componentId)
    await screen.findByRole('button')
    canvas.unmountBody()
    expect(count('a')).toBe(1)
    canvas.mountBody(componentId)
    fireEvent.click(await screen.findByRole('button'))
    await waitFor(() => expect(count('b')).toBe(1))
    expect(count('a')).toBe(0)
    await canvas.close(componentId)
    expect(count('b')).toBe(0)
  })

  it.each([[], ['not-mine'], ['mine', 'mine']] as const)('settles claims %j', async (...claims) => {
    const { canvas, first, service } = await bench()
    const { componentId } = await first()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => { error.mockRestore() })
    claims.forEach((answer, index) => service.registerContentProvider({ id: 'p' + index, resolve: async () => answer }))
    canvas.mountBody(componentId)
    await screen.findByText(claims.length === 2 ? /Two providers/ : /cannot be displayed/)
    if (claims.length === 2) expect(error).toHaveBeenCalledWith(expect.any(String), ['p0', 'p1'])
  })

  it('waits for all providers, aborts timeouts and ignores a late claim after retry', async () => {
    const { canvas, first, service, runtime } = await bench(50)
    const { componentId } = await first()
    const late = Promise.withResolvers<'mine'>()
    const signals: AbortSignal[] = []
    service.registerContentProvider({ id: 'slow', resolve: async (_target, _host, signal) => {
      signals.push(signal)
      return signals.length === 1 ? late.promise : 'not-mine'
    } })
    service.registerContentProvider({ id: 'probe', resolve: async () => 'mine' })
    runtime.slots.register({ name: 'oa.chat.content', key: 'probe' }, Probe)
    canvas.mountBody(componentId)
    expect(screen.queryByRole('button')).toBeNull()
    const retry = await screen.findByText('Retry')
    expect(signals[0]?.aborted).toBe(true)
    fireEvent.click(retry)
    await screen.findByText(/"session":"a"/)
    await act(async () => { late.resolve('mine') })
    expect(screen.getByText(/"session":"a"/)).toBeDefined()
    canvas.unmountBody()
    expect(signals[1]?.aborted).toBe(true)
  })
})

it('mounts the shared conversation factory and gives keyboard focus to the embedded input only on request', async () => {
  const { canvas, first, runtime, count } = await bench()
  const fonts = Object.getOwnPropertyDescriptor(document, 'fonts')
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() })
  onTestFinished(() => {
    if (fonts) Object.defineProperty(document, 'fonts', fonts)
    else Reflect.deleteProperty(document, 'fonts')
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const { ctx } = runtime
  ctx.provide('configForms', {
    developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope,
  } as never)
  ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await runtime.mount({ inject: [...conversationInject], apply: conversation }, syncedConfig({
    busyEnter: 'queue', maxConcurrentFileUploads: 2,
  }))
  await runtime.mount({ inject: [...embeddedInject], apply: embedded })
  const { componentId } = await first()
  canvas.focus.set({ seq: 1, taken: 0 })
  canvas.mountBody(componentId)
  await waitFor(() => {
    expect(document.querySelector('[data-composer-input]')).not.toBeNull()
    expect(document.activeElement?.closest('[data-composer-input]')).not.toBeNull()
    expect(canvas.focus.getSnapshot().taken).toBe(1)
  })
  expect(count('a')).toBe(2)
  act(() => { canvas.visible.set(false) })
  expect(ctx.uiSession.surfaces.shown.getSnapshot().has(sid('a'))).toBe(true)
  expect(ctx.uiSession.surfaces.viewing.getSnapshot().has(sid('a'))).toBe(false)
  canvas.unmountBody()
  expect(count('a')).toBe(1)
})
