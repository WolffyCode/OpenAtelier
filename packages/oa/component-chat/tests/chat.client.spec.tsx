// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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
import { canvasHarness, LOCAL_HOST, settle } from '../../canvas/tests/support/canvas-harness.client.ts'
import { createOccurrence } from '../../canvas/src/client/occurrences.ts'
import { componentContractProblems, cancelLeavesNothing } from '../../canvas/tests/support/component-contract.client.ts'

const sid = (id: string) => brandString<SessionId>(id)
const workspaceId = brandString<WorkspaceId>('中文 目录')
const state = (id: string) => ({ target: { type: 'session' as const, session: toOaSessionId(sid(id)) } })
// The list groups Sessions under their workspace; a row is picked inside its workspace's group.
const sessionRowIn = (workspace: string) => {
  const row = screen.getByRole('group', { name: workspace }).querySelector('[data-session-row]')
  if (!row) throw new Error('No session row in ' + workspace)
  return row
}
const listedWorkspaces = () => screen.getAllByRole('group').map(group => group.getAttribute('aria-label')).filter(name => name?.endsWith('区 工作室'))

async function bench(timeout = 3000, real?: ReturnType<typeof canvasHarness>) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('en')
  ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const canvas = new FakeCanvas(runtime)
  await canvas.declare(real?.model)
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
  ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
  ctx.provide('hosts', { local: real ? LOCAL_HOST : brandString<HostId>('local') } as never)
  for (const id of ['a', 'b', 'child']) {
    const title = 'Chat ' + id
    await runtime.sessions.add({ id, summary: { title, displayTitle: title } })
  }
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

  it('opens a conversation the user asks for beside the focused card (L5)', async () => {
    const { canvas, owner } = await bench()
    owner.open(sid('a'))
    await waitFor(() => { expect(canvas.components.getSnapshot()).toHaveLength(1) })
    const focusedCard = canvas.focused.getSnapshot()?.cardId
    owner.open(sid('b'))
    await waitFor(() => { expect(canvas.components.getSnapshot()).toHaveLength(2) })
    expect(canvas.opens).toEqual([{ userInitiated: true }, { userInitiated: true, near: focusedCard }])
  })

  it('round-trips a child, excludes routing from identity and preserves absent target data', async () => {
    const { canvas, owner } = await bench()
    owner.open({ parentSessionId: sid('a'), childSessionId: sid('child'), mode: 'continuable' })
    await waitFor(() => { expect(canvas.components.getSnapshot()).toHaveLength(1) })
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
  return <button onClick={() => { info.replaceTarget(state('b').target) }}>{JSON.stringify(info.target)}</button>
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
    await waitFor(() => { expect(count('b')).toBe(1) })
    expect(count('a')).toBe(0)
    await canvas.close(componentId)
    expect(count('b')).toBe(0)
  })

  it.each([[], ['not-mine'], ['mine', 'mine']] as const)('settles claims %j', async (...claims) => {
    const { canvas, first, service } = await bench()
    const { componentId } = await first()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => { error.mockRestore() })
    claims.forEach((answer, index) => service.registerContentProvider({ id: 'p' + String(index), resolve: async () => answer }))
    canvas.mountBody(componentId)
    await screen.findByText(claims.length === 2 ? /Two providers/ : /cannot be displayed/)
    if (claims.length === 2) expect(error).toHaveBeenCalledWith(expect.any(String), ['p0', 'p1'])
  })

  it('mounts the body in the same render when every provider can answer at once, with no loading line (K12)', async () => {
    const { canvas, first, service, runtime } = await bench()
    const { componentId } = await first()
    const resolve = vi.fn(async () => 'mine' as const)
    service.registerContentProvider({ id: 'probe', resolve, claimNow: () => 'mine' })
    runtime.slots.register({ name: 'oa.chat.content', key: 'probe' }, Probe)
    canvas.mountBody(componentId)
    await screen.findByText(/"session":"a"/)
    expect(screen.queryByText('Loading…')).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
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
  // The body lets go of the session after the commit that unmounted it (a tab moving cards keeps it open).
  await act(async () => { await Promise.resolve() })
  expect(count('a')).toBe(1)
})

describe('recent conversations', () => {
  async function recentBench(real?: ReturnType<typeof canvasHarness>) {
    const b = await bench(3000, real)
    const { runtime, canvas } = b
    await runtime.sessions.updateSummary('a', { displayTitle: '同名会话', updatedAt: 42 })
    await runtime.sessions.updateSummary('b', { displayTitle: '同名会话', updatedAt: 20 })
    await runtime.workspaces.update((draft) => {
      draft.items = ['北区 工作室', '南区 工作室'].map((title, index) => ({
        title, path: '/中文 目录/' + title, workspaceId: brandString<WorkspaceId>(title),
        sessionIds: [sid(index === 0 ? 'a' : 'b')], createdAt: '', updatedAt: '',
      }))
      draft.archivedSessionIds = [sid('child')]
    })
    const choose = () => {
      const result = canvas.createCard({ userInitiated: true, first: { kind: CHAT_KIND, mode: 'create' } })
      fireEvent.click(screen.getByRole('button', { name: 'Recent sessions' }))
      return result
    }
    return { ...b, choose }
  }

  it.each(['new', 'recent'] as const)('hands a %s picker reservation to CanvasModel without rebuilding the binding', async (path) => {
    const real = canvasHarness({ createViews: ['@openatelier/component-chat#chat'] })
    const { runtime, count } = await recentBench(real)
    const id = path === 'new' ? 'a' : 'b'
    const counts: number[] = []
    onTestFinished(runtime.sessions.retainInfo(sid(id)).subscribe(() => counts.push(count(id))))
    const opening = real.model.createCard({ userInitiated: true, first: { kind: CHAT_KIND, mode: 'create' } })
    await settle()
    const tab = real.model.drawn.getSnapshot().flatMap(card => card.tabs).find(item => item.kind === 'placeholder')
    if (tab?.kind !== 'placeholder') throw new Error('Missing create view')
    const info = createOccurrence(tab.placeholder, real.model)
    const atAbort = vi.fn(() => runtime.sessions.binding(id))
    info.getSnapshot().context.signal.addEventListener('abort', atAbort, { once: true })
    runtime.renderSlot('canvas.component.create', {}, {
      entryKey: '@openatelier/component-chat#chat', hookContext: info,
    })
    if (path === 'recent') {
      fireEvent.click(screen.getByRole('button', { name: 'Recent sessions' }))
      fireEvent.click(sessionRowIn('南区 工作室'))
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    }
    const result = await opening
    if (result.status !== 'opened') throw new Error('Missing component')
    expect(atAbort).toHaveBeenCalledOnce()
    expect(atAbort.mock.results[0]?.value).toBe(runtime.sessions.binding(id))
    expect(counts).toEqual([1])
    await real.model.close(result.cardId)
    expect(counts).toEqual([1, 0])
  })

  it('keeps the registered chat identity through a canvas write and rejects orphaned reservations', async () => {
    const real = canvasHarness()
    const register = vi.spyOn(real.model, 'registerType')
    const { owner, count } = await bench(3000, real)
    const type = register.mock.calls[0]![0]
    const create = vi.fn(async () => sid('a'))
    real.failures.push(new Error('first write'))
    await expect(owner.create({ cause: 'new', create })).rejects.toThrow('first write')
    expect(create).not.toHaveBeenCalled()
    const prepare = vi.fn(() => { expect(count('a')).toBe(1) })
    await expect(owner.create({ cause: 'new', create, prepare })).resolves.toBe('a')
    expect(prepare).toHaveBeenCalledOnce()
    expect(count('a')).toBe(1)
    const persisted = [...real.records.getSnapshot().components.values()].map(row => row.state)
    expect(persisted).toEqual([state('a')])
    const child = { target: { ...state('child').target, parent: toOaSessionId(sid('a')) } }
    expect(componentContractProblems(type, {
      states: [state('a'), child], persisted,
      accepted: [{ scene: 'openatelier.core/conversation', target: child }],
      declined: [{ scene: 'openatelier.core/conversation', target: { target: { type: 'not-installed' } } } as never],
    })).toEqual([])
    await expect(cancelLeavesNothing(type)).resolves.toBe(true)
  })

  it.each(['new', 'recent'] as const)('holds a %s selection continuously when the placeholder ends before publication', async (path) => {
    const { canvas, runtime, count } = await recentBench()
    const id = path === 'new' ? 'a' : 'b'
    const counts: number[] = []
    const stop = runtime.sessions.retainInfo(sid(id)).subscribe(() => counts.push(count(id)))
    onTestFinished(stop)
    const creation = canvas.createCard({ userInitiated: true, first: { kind: CHAT_KIND, mode: 'create' } })
    const placeholder = [...canvas.pending.values()][0]!
    const atAbort = vi.fn(() => runtime.sessions.binding(id))
    placeholder.signal.addEventListener('abort', atAbort, { once: true })
    if (path === 'recent') {
      fireEvent.click(screen.getByRole('button', { name: 'Recent sessions' }))
      fireEvent.click(sessionRowIn('南区 工作室'))
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    }
    await expect(creation).resolves.toMatchObject({ status: 'opened' })
    expect(counts).toEqual([1])
    expect(atAbort.mock.results[0]?.value).toBe(runtime.sessions.binding(id))
    expect(count(id)).toBe(1)
  })

  it.each(['new', 'recent'] as const)('releases a %s selection when the placeholder is withdrawn without publication', async (path) => {
    const { canvas, choose, runtime, count } = await recentBench()
    canvas.withdrawSelection = true
    const id = path === 'new' ? 'a' : 'b'
    const counts: number[] = []
    onTestFinished(runtime.sessions.retainInfo(sid(id)).subscribe(() => counts.push(count(id))))
    const creation = path === 'recent'
      ? choose()
      : canvas.createCard({ userInitiated: true, first: { kind: CHAT_KIND, mode: 'create' } })
    if (path === 'recent') {
      fireEvent.click(sessionRowIn('南区 工作室'))
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    }
    await expect(creation).resolves.toEqual({ status: 'cancelled' })
    expect(counts).toEqual([1, 0])
    expect(canvas.components.getSnapshot()).toHaveLength(0)
    expect(runtime.sessions.binding(id)).toBeUndefined()
  })

  it('orders non-blank conversations by activity and omits unused blanks', async () => {
    const { runtime, choose } = await recentBench()
    await runtime.sessions.add({ id: 'unused', summary: { blank: true, displayTitle: 'Unused blank', updatedAt: 100 } })
    await runtime.sessions.updateSummary('b', { updatedAt: 53 })
    void choose()
    const titles = listedWorkspaces
    expect(titles()).toEqual(['南区 工作室', '北区 工作室'])
    expect(screen.queryByText('Unused blank')).toBeNull()
    await runtime.sessions.updateSummary('a', { updatedAt: 55 })
    expect(titles()).toEqual(['北区 工作室', '南区 工作室'])
  })

  it('filters by title and workspace only, never asks the Host to search contents, and leaves archived out of All', async () => {
    const { choose, runtime } = await recentBench()
    const search = vi.spyOn(runtime.sessions, 'search')
    void choose()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '北区' } })
    expect(listedWorkspaces()).toEqual(['北区 工作室'])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Chat child' } })
    expect(screen.queryByRole('button', { name: /Chat child/ })).toBeNull()
    expect(search).not.toHaveBeenCalled()
  })

  it('prevents another picker from taking a session whose card is still being published', async () => {
    const { choose, canvas, owner, count } = await recentBench()
    canvas.publishAfterReturn = true
    await owner.create({ cause: 'new', workspaceId, create: async () => sid('a') })
    const result = choose()
    fireEvent.click(sessionRowIn('北区 工作室'))
    expect((await screen.findByRole('alert')).textContent).toBe('This session is opening.')
    expect(count('a')).toBe(1)
    await act(async () => { canvas.publish() })
    fireEvent.click(sessionRowIn('北区 工作室'))
    const existing = canvas.components.getSnapshot()[0]!
    await expect(result).resolves.toEqual({ status: 'revealed', cardId: existing.cardId, componentId: existing.id })
    expect(count('a')).toBe(1)
    expect(canvas.cards.getSnapshot()).toHaveLength(1)
  })

  it('filters identical titles by workspace and retains the chosen id instead of opening a blank', async () => {
    const { choose, count, connect } = await recentBench()
    const result = choose()
    expect(screen.getAllByText('同名会话')).toHaveLength(2)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '南区' } })
    expect(screen.queryByText('北区 工作室')).toBeNull()
    fireEvent.click(sessionRowIn('南区 工作室'))
    await expect(result).resolves.toMatchObject({ status: 'opened' })
    expect(count('b')).toBe(1)
    expect(count('a')).toBe(0)
    expect(connect).not.toHaveBeenCalled()
  })

  it('folds a workspace group from its header and keeps the fold while the list stays open', async () => {
    const { choose } = await recentBench()
    void choose()
    const header = within(screen.getByRole('group', { name: '北区 工作室' })).getByRole('button', { expanded: true })
    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(within(screen.getByRole('group', { name: '北区 工作室' })).queryByRole('button', { name: /同名会话/ })).toBeNull()
    expect(within(screen.getByRole('group', { name: '南区 工作室' })).getByRole('button', { name: /同名会话/ })).toBeDefined()
    fireEvent.click(header)
    expect(within(screen.getByRole('group', { name: '北区 工作室' })).getByRole('button', { name: /同名会话/ })).toBeDefined()
  })

  it('reveals a closed card, transfers focus and removes the new placeholder', async () => {
    const { first, canvas, choose } = await recentBench()
    const original = await first()
    await canvas.close(original.cardId)
    const reveal = vi.spyOn(canvas, 'reveal')
    const result = choose()
    expect(screen.getByLabelText('On this canvas')).toBeDefined()
    fireEvent.click(sessionRowIn('北区 工作室'))
    await expect(result).resolves.toEqual({ status: 'revealed', cardId: original.cardId, componentId: original.componentId })
    expect(reveal).toHaveBeenCalledExactlyOnceWith(original.componentId, { userInitiated: true, focus: true })
    expect(canvas.cards.getSnapshot()).toHaveLength(1)
    expect(canvas.cards.getSnapshot()[0]?.status).toBe('open')
  })

  it('restores an archived session from the island and keeps the list usable after a refusal', async () => {
    const { runtime, unarchive, canvas } = await recentBench()
    runtime.renderSlot('oa.shell.island.item', {})
    runtime.renderSlot('shell.overlay', {})
    fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
    fireEvent.click(screen.getByRole('button', { name: /^Archived/ }))
    expect(screen.getByRole('button', { name: /Chat child/ }).dataset.archived).toBe('true')
    unarchive.mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(screen.getByRole('button', { name: 'Unarchive' }))
    await screen.findByText('denied')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unarchive' }))
    })
    expect(unarchive).toHaveBeenCalledTimes(2)
    await runtime.workspaces.update((draft) => { draft.archivedSessionIds = [] })
    expect(screen.queryByText('Chat child')).toBeNull()
    expect(unarchive).toHaveBeenLastCalledWith(sid('child'))
    expect(canvas.cards.getSnapshot()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /^All/ }))
    fireEvent.click(screen.getByRole('button', { name: /Chat child/ }))
    await waitFor(() => { expect(canvas.components.getSnapshot()[0]?.state).toEqual(state('child')) })
    await waitFor(() => { expect(screen.queryByRole('searchbox')).toBeNull() })
  })
})
