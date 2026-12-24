// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { apply as conversation, inject as conversationInject } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { apply as embedded, inject as embeddedInject } from '@openatelier/chat-content-embedded/client'
import { defaultAppearance, SlotTestRuntime, syncedConfig, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceNavigationOwner } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { ChatContentInfo, WorkspaceSwitch } from '../src/client/service.ts'
import { apply, inject } from '../src/client/index.ts'
import { titleOf } from '../src/client/sessions.ts'
import { CHAT_KIND, CHAT_SCENES } from '../src/contract.ts'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import { ReferenceChatTargets } from '@deepseek-ai/dsh-client-ui-reference/src/client/chat-targets.ts'
import { FakeCanvas } from './support/fake-canvas.client.tsx'
import { canvasHarness, LOCAL_HOST, settle } from '../../canvas/tests/support/canvas-harness.client.ts'
import { abandonedStartLeavesNothing, componentContractProblems } from '../../canvas/tests/support/component-contract.client.ts'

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

async function bench(timeout = 3000, real?: ReturnType<typeof canvasHarness>, released?: SessionId) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  locale.setLocale('en')
  ctx.provide('locale', locale)
  ctx.provide('pluginIcons', new PluginIconRegistry())
  runtime.slots.installLocale(locale)
  const canvas = new FakeCanvas(runtime)
  await canvas.declare(real === undefined ? undefined : Object.assign(real.model, { lightDrop: () => {} }))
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
  ctx.provide('agentSessions', {
    onCommand: () => () => {}, keepDrafts: () => {},
    agents: createSnapshotStore([]), states: createSnapshotStore(new Map()),
    sessions: createSnapshotStore(new Map()), choices: createSnapshotStore(new Map()),
    showStarted: () => () => {}, showSessions: () => () => {}, openBlanks: () => () => {},
  } as never)
  ctx.provide('appearance', defaultAppearance() as never)
  ctx.provide('contextMenus', { register: () => () => {} } as never)
  const chatTargets = new ReferenceChatTargets()
  ctx.provide('referenceChatTargets', chatTargets)
  ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
  ctx.provide('hosts', { local: real ? LOCAL_HOST : brandString<HostId>('local') } as never)
  // Connected throughout: the conversations here never lose their backend.
  ctx.provide('hostStatus', { local: { status: createSnapshotStore({ state: 'connected', since: 0 }), reconnect: () => {} } } as never)
  for (const id of ['a', 'b', 'child']) {
    const title = 'Chat ' + id
    await runtime.sessions.add({ id, summary: { title, displayTitle: title } })
  }
  const receive = vi.spyOn(runtime.sessions, 'applyDetachedSessions')
  if (released) {
    await runtime.workspaces.update((draft) => {
      draft.detached = [{ sessionId: released, parentId: sid('a'), detachedAt: 1 }]
    })
  }
  const plugin = await runtime.mount({ apply, inject }, syncedConfig({ contentResolveTimeoutMs: timeout }))
  const first = async () => {
    const result = await canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state: state('a') }, userInitiated: true })
    if (result.status !== 'opened') throw new Error('Expected an open chat')
    return result
  }
  // The references that own a Session: the history connections of the tabs in sight are counted on their own.
  const count = (id: string) => {
    const info = runtime.sessions.retainInfo(sid(id)).getSnapshot()
    return info.referenceCount - (info.retainedBy.oaCanvasInSight ?? 0)
  }
  const connectedInSight = (id: string) => runtime.sessions.retainInfo(sid(id)).getSnapshot().retainedBy.oaCanvasInSight ?? 0
  return {
    runtime, canvas, first, count, connectedInSight, owner, connect, unarchive, plugin, service: ctx.chatComponent, chatTargets, receive,
  }
}

describe('conversation card', () => {
  it('replays releases at mount and on replacement, ignores unrelated updates and unsubscribes on disposal', async () => {
    const { runtime, plugin, receive } = await bench(3000, undefined, sid('child'))
    expect(receive).toHaveBeenCalledExactlyOnceWith([sid('child')])
    await runtime.workspaces.update((draft) => { draft.archivedSessionIds = [sid('a')] })
    expect(receive).toHaveBeenCalledTimes(1)
    await runtime.workspaces.update((draft) => {
      draft.detached = [...(draft.detached ?? []), { sessionId: sid('b'), parentId: sid('a'), detachedAt: 2 }]
    })
    expect(receive).toHaveBeenLastCalledWith([sid('child'), sid('b')])
    await plugin.dispose()
    await runtime.workspaces.update((draft) => {
      draft.detached = [...(draft.detached ?? []), { sessionId: sid('third'), parentId: sid('a'), detachedAt: 3 }]
    })
    expect(receive).toHaveBeenCalledTimes(2)
  })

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

  it.each(['cancelled', 'rejected', 'choosing', 'throw'])('releases a prepared reference on %s', async (outcome) => {
    const { canvas, owner, count } = await bench()
    const error = new Error('placement failed')
    vi.spyOn(canvas, 'createCard').mockImplementationOnce(async ({ first }) => {
      if (first?.mode !== 'init') throw new Error('Expected deferred initialization')
      await first.init(new AbortController().signal)
      expect(count('a')).toBe(1)
      if (outcome === 'throw') throw error
      if (outcome === 'rejected') return { status: 'rejected', reason: 'invalid-target' }
      if (outcome === 'choosing') return { status: 'choosing', candidates: [], picked: Promise.resolve(undefined) }
      return { status: 'cancelled' }
    })
    const opening = owner.create({ cause: 'fork', create: async () => sid('a') })
    if (outcome === 'throw') await expect(opening).rejects.toBe(error)
    else await expect(opening).resolves.toBeUndefined()
    expect(count('a')).toBe(0)
  })

  async function pendingSwitch(settings?: Promise<void>) {
    const test = await bench()
    const { first, canvas, connect } = test
    const { cardId, componentId } = await first()
    const controller = new AbortController()
    const write = Promise.withResolvers<Awaited<ReturnType<ChatContentInfo['replaceTarget']>>>()
    const replaceTarget = vi.fn(() => write.promise)
    const selected = createSnapshotStore(true)
    const info: ChatContentInfo = {
      ...state('a'), host: undefined, replaceTarget, focus: { claimFocus: vi.fn(), focusTaken: vi.fn() },
      component: {
        id: componentId, cardId, kind: CHAT_KIND, hostId: undefined, state: state('a'), selected,
        visible: selected, viewed: selected, focused: selected, signal: controller.signal, focusRequest: canvas.focus,
      },
    }
    connect.mockResolvedValueOnce(sid('b'))
    const drafts = new Map([[sid('a'), 'follow the tab']])
    const moveDraft = vi.fn<WorkspaceSwitch['moveDraft']>((id, from = sid('a')) => {
      drafts.set(id, drafts.get(from) ?? '')
      drafts.delete(from)
    })
    const carrySettings = vi.fn<WorkspaceSwitch['carrySettings']>(() => Promise.resolve())
    const readyToMove = vi.fn(() => Promise.resolve())
    const pick = (workspace: WorkspaceId, signal: AbortSignal) =>
      test.service.switchWorkspace({ info, workspace, signal, carrySettings, readyToMove, moveDraft })
    if (settings !== undefined) carrySettings.mockReturnValueOnce(settings)
    const switchTab = pick(workspaceId, controller.signal)
    await waitFor(() => { expect(settings === undefined ? replaceTarget : carrySettings).toHaveBeenCalled() })
    if (settings === undefined) expect(replaceTarget).toHaveBeenCalledWith(state('b').target)
    const publish = (id: string) => {
      canvas.components.set(canvas.components.getSnapshot().map(item => ({ ...item, state: state(id) })))
    }
    return { ...test, write, replaceTarget, carrySettings, readyToMove, moveDraft, switchTab, controller, pick, publish, drafts }
  }

  it.each(['written', 'rejected'] as const)('takes a write accepted after the change was given up back, and hands the draft over only when that is %s', async (status) => {
    const { switchTab, controller, write, publish, replaceTarget, moveDraft, count } = await pendingSwitch()
    publish('b')
    controller.abort()
    replaceTarget.mockImplementationOnce(() => {
      if (status === 'rejected') return Promise.resolve({ status, reason: 'refused' })
      publish('a')
      return Promise.resolve({ status })
    })
    write.resolve({ status: 'written' })
    await switchTab
    expect(replaceTarget).toHaveBeenLastCalledWith(state('a').target)
    expect(moveDraft).toHaveBeenCalledTimes(status === 'written' ? 0 : 1)
    expect([count('a'), count('b')]).toEqual(status === 'written' ? [1, 0] : [0, 1])
  })

  it('uses the conversation of a card nothing is written in for a new one, changing its project with its settings', async () => {
    const { first, runtime, service, canvas } = await bench()
    const { cardId } = await first()
    const isUnwritten = vi.fn(() => false)
    const carrySettings = vi.fn(() => Promise.resolve())
    service.registerContentProvider({ id: 'probe', resolve: async () => 'mine', claimNow: () => 'mine', isUnwritten, carrySettings })
    const create = vi.fn(async () => sid('b'))
    const reuse = (workspace?: WorkspaceId) => service.reuseUnwritten({ cardId, workspaceId: workspace, create })
    const shown = () => canvas.components.getSnapshot().map(item => item.state)
    isUnwritten.mockReturnValue(true)
    // One that has messages is not a new one, whatever its draft.
    expect(await reuse()).toBeUndefined()
    await runtime.sessions.updateSummary(sid('a'), { blank: true })
    isUnwritten.mockReturnValue(false)
    expect(await reuse()).toBeUndefined()
    isUnwritten.mockReturnValue(true)
    expect(await reuse()).toBe('a')
    expect(create).not.toHaveBeenCalled()
    expect(await reuse(workspaceId)).toBe('b')
    expect(carrySettings).toHaveBeenCalledExactlyOnceWith(sid('b'), sid('a'))
    expect(shown()).toEqual([state('b')])
  })

  it('sets the new Session like the one shown before any tab shows it', async () => {
    const settings = Promise.withResolvers<undefined>()
    const { switchTab, write, replaceTarget, carrySettings, moveDraft } = await pendingSwitch(settings.promise)
    expect(carrySettings).toHaveBeenCalledExactlyOnceWith(sid('b'), sid('a'))
    expect(replaceTarget).not.toHaveBeenCalled()
    settings.resolve(undefined)
    await waitFor(() => { expect(replaceTarget).toHaveBeenCalledWith(state('b').target) })
    write.resolve({ status: 'written' })
    await switchTab
    expect(moveDraft).toHaveBeenCalledOnce()
  })

  it('stays on the Session shown, with its draft, when the new one cannot be set like it', async () => {
    const settings = Promise.withResolvers<undefined>()
    const { switchTab, replaceTarget, moveDraft, count } = await pendingSwitch(settings.promise)
    settings.reject(new Error('the mode was lost'))
    await expect(switchTab).rejects.toThrow('the mode was lost')
    expect(replaceTarget).not.toHaveBeenCalled()
    expect(moveDraft).not.toHaveBeenCalled()
    expect([count('a'), count('b')]).toEqual([1, 0])
  })

  it.each(['ends', 'is given up'])('keeps showing the Session a word is spelled in until that %s', async (outcome) => {
    const { switchTab, controller, write, publish, replaceTarget, readyToMove, moveDraft, count } = await pendingSwitch()
    const spelled = Promise.withResolvers<undefined>()
    readyToMove.mockImplementationOnce(() => spelled.promise)
    publish('b')
    write.resolve({ status: 'written' })
    await waitFor(() => { expect(readyToMove).toHaveBeenCalledOnce() })
    expect(moveDraft).not.toHaveBeenCalled()
    expect([count('a'), count('b')]).toEqual([1, 1])
    replaceTarget.mockImplementationOnce(() => {
      publish('a')
      return Promise.resolve({ status: 'written' })
    })
    if (outcome === 'is given up') controller.abort()
    spelled.resolve(undefined)
    await switchTab
    expect(moveDraft).toHaveBeenCalledTimes(outcome === 'ends' ? 1 : 0)
    expect([count('a'), count('b')]).toEqual(outcome === 'ends' ? [0, 1] : [1, 0])
  })

  it('waits for the write of a change given up on the same tab, and transfers the draft from the Session it went back to', async () => {
    const { pick, switchTab, controller, write, publish, drafts, count, connect, replaceTarget, service, owner } = await pendingSwitch()
    publish('b')
    controller.abort()
    connect.mockResolvedValueOnce(sid('child'))
    for (const id of ['a', 'child']) replaceTarget.mockImplementationOnce(async () => {
      publish(id)
      return { status: 'written' }
    })
    const later = pick(brandString<WorkspaceId>('second'), new AbortController().signal)
    expect(connect).toHaveBeenCalledTimes(1)
    write.resolve({ status: 'written' })
    await Promise.all([switchTab, later])
    expect([...service.sessionsOnCanvas.getSnapshot()]).toEqual(['child'])
    expect([...drafts]).toEqual([['child', 'follow the tab']])
    expect([count('a'), count('b'), count('child')]).toEqual([0, 0, 1])
    const create = vi.fn(async () => sid('b'))
    await owner.create({ workspaceId, cause: 'new', create })
    expect(create).toHaveBeenCalledWith(['child'])
    expect(service.sessionsOnCanvas.getSnapshot().size).toBe(2)
  })

  it.each(['refuse', 'throw'])('releases a workspace reservation before the next creation on %s', async (outcome) => {
    const { switchTab, write, count, moveDraft, owner } = await pendingSwitch()
    expect([count('a'), count('b')]).toEqual([1, 1])
    expect(moveDraft).not.toHaveBeenCalled()
    const create = vi.fn(async (excluded: readonly SessionId[]) => {
      expect(count('b')).toBe(0)
      expect(excluded).toEqual(['a'])
      return sid('b')
    })
    const next = owner.create({ workspaceId, cause: 'new', create })
    expect(create).not.toHaveBeenCalled()
    if (outcome === 'throw') {
      const failure = new Error('invalid state')
      write.reject(failure)
      await expect(switchTab).rejects.toBe(failure)
    } else {
      write.resolve({ status: 'rejected', reason: 'refused' })
      await switchTab
    }
    expect(moveDraft).not.toHaveBeenCalled()
    await expect(next).resolves.toBe('b')
  })

  it.each([
    { left: 'a new one\'s settings', isReset: () => Promise.resolve(true), used: 'left' },
    { left: 'more than a new one has', isReset: () => Promise.resolve(false), used: 'made' },
    { left: 'nobody can tell what', isReset: () => Promise.reject(new Error('offline')), used: 'made' },
  ])('uses a blank conversation that was left for a new one only as a new one: left with $left', async ({ isReset, used }) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { owner, runtime, service, canvas } = await bench()
    for (const id of ['left', 'older']) await runtime.sessions.add({ id, summary: { blank: true } })
    const resetBlank = vi.fn(isReset)
    service.registerContentProvider({ id: 'probe', resolve: () => Promise.resolve('mine'), resetBlank })
    const create = vi.fn((exclude: readonly SessionId[]) => {
      expect(canvas.components.getSnapshot()).toEqual([])
      return Promise.resolve(exclude.includes(sid('left')) ? sid('made') : sid('left'))
    })
    await runtime.sessions.add({ id: 'made', summary: { blank: false } })
    await expect(owner.create({ cause: 'new', workspaceId, create })).resolves.toBe(used)
    expect(resetBlank).toHaveBeenCalledExactlyOnceWith(state('left').target, 'local')
    // Every blank one there was is passed over, so that the one made is new.
    if (used === 'made') expect(create).toHaveBeenLastCalledWith([sid('left'), sid('older')])
    else expect(create).toHaveBeenCalledOnce()
  })

  it('asks nobody to set a Session just made back', async () => {
    const { owner, runtime, service } = await bench()
    const resetBlank = vi.fn(() => Promise.resolve(true))
    service.registerContentProvider({ id: 'probe', resolve: () => Promise.resolve('mine'), resetBlank })
    const create = async () => {
      await runtime.sessions.add({ id: 'made', summary: { blank: true } })
      return sid('made')
    }
    await expect(owner.create({ cause: 'new', workspaceId, create })).resolves.toBe('made')
    expect(resetBlank).not.toHaveBeenCalled()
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

  it('keeps the Session of a card closed for undo from a new conversation, so the undo brings back two different ones', async () => {
    // A closed card keeps its tabs to reopen (its undo bar, then ⇧⌘T), so its blank Session stays out of reuse.
    const { canvas, owner } = await bench()
    const create = vi.fn(async (exclude: readonly SessionId[]) => exclude.includes(sid('a')) ? sid('b') : sid('a'))
    await expect(owner.create({ cause: 'new', workspaceId, create })).resolves.toBe('a')
    const closed = canvas.cards.getSnapshot()[0]!.id
    await canvas.close(closed)
    await expect(owner.create({ cause: 'new', workspaceId, create })).resolves.toBe('b')
    await canvas.reveal(closed, { userInitiated: true, focus: true })
    const sessions = canvas.components.getSnapshot().map(item => (item.state as ReturnType<typeof state>).target.session)
    expect(sessions).toEqual([toOaSessionId(sid('a')), toOaSessionId(sid('b'))])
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

  it('reports no unfinished work: closing a conversation never stops its Session (卡片实现规格 8.1)', async () => {
    const { canvas } = await bench()
    expect(canvas.type.unfinished).toBeUndefined()
  })

  it('observes the archived catalog, restores through Workspace and marks a missing target', async () => {
    const { canvas, runtime, first, unarchive } = await bench()
    const { componentId, cardId } = await first()
    const ref = { id: componentId, cardId, hostId: undefined, state: state('a') }
    const availability = canvas.type.availability!(ref)
    expect(availability.getSnapshot().kind).toBe('ok')
    await runtime.workspaces.update((draft) => { draft.archivedSessionIds = [sid('a')] })
    const result = availability.getSnapshot()
    if (result.kind !== 'archived' || !('restore' in result)) throw new Error('Missing archive action')
    await result.restore()
    expect(unarchive).toHaveBeenCalledExactlyOnceWith(sid('a'))
    expect(canvas.type.availability!({ ...ref, state: state('gone') }).getSnapshot().kind).toBe('missing')
    // Archived in the workspaces, and not in the Session list yet: nothing can show it.
    await runtime.workspaces.update((draft) => { draft.archivedSessionIds = [sid('gone')] })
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
    expect(type.mergeSame!(parsed, state('child'))).toBe(parsed)
    expect(type.state.safeParse({ target: { type: 'session', session: 12 } }).success).toBe(false)
    const missing = { target: { type: 'not-installed', path: '中文 目录' } }
    expect(type.state.parse(missing)).toEqual(missing)
    const component = canvas.components.getSnapshot()[0]!
    const ref = { ...component, state: type.state.parse(missing) }
    expect(type.availability!(ref).getSnapshot().kind).toBe('needs-plugin')
    expect(type.accepts![CHAT_SCENES.conversation]!(ref.state, undefined)).toBeUndefined()
    expect(type.title!({ ...component, state: parsed }).getSnapshot()).toBe('Chat child')
  })

  it('names a subagent without a title as its main conversation called it, and nobody by an id', () => {
    const summary = (more: object) => ({ id: sid('child'), displayTitle: 'Look around', origin: 'subagent', ...more }) as never
    expect(titleOf(summary({}))).toBe('Look around')
    expect(titleOf(summary({ title: 'Found it' }))).toBe('Found it')
    expect(titleOf(summary({ displayTitle: 'child' }))).toBeUndefined()
    expect(titleOf(summary({ origin: undefined }))).toBeUndefined()
    expect(titleOf(undefined)).toBeUndefined()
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
    expect(canvas.type.accepts![CHAT_SCENES.conversation]!(parsed, undefined)).toEqual(value)
    stop()
    expect(canvas.type.accepts![CHAT_SCENES.conversation]!(parsed, undefined)).toBeUndefined()
  })

  it('opens a sub-agent a conversation links to as that sub-agent\'s own conversation, under its parent', async () => {
    const { canvas } = await bench()
    const accept = canvas.type.accepts![CHAT_SCENES.subagent]!
    const child = accept({ address: 'dsh-resource://subagentchat/session/child?parent=a&mode=one-shot' }, undefined)
    expect(child).toEqual({ target: { type: 'session', session: 'child', parent: 'a' } })
    expect(canvas.type.identity!(child!)).toBe(canvas.type.identity!(state('child')))
    expect(accept({ address: 'dsh-resource://subagentchat/session/root' }, undefined)).toEqual({ target: { type: 'session', session: 'root' } })
    expect(accept({ address: 'dsh-resource://file/session/a//proj/x.ts' }, undefined)).toBeUndefined()
  })

  it('makes a blank Session for the grid\'s chat icon, leaving out the Sessions already on the canvas', async () => {
    const { canvas, count, connect } = await bench()
    await expect(canvas.startInGrid()).resolves.toMatchObject({ status: 'opened' })
    expect(connect).toHaveBeenLastCalledWith(workspaceId, { exclude: [] })
    expect(count('a')).toBe(1)
    connect.mockResolvedValueOnce(sid('b'))
    await expect(canvas.startInGrid()).resolves.toMatchObject({ status: 'opened' })
    expect(connect).toHaveBeenLastCalledWith(workspaceId, { exclude: [sid('a')] })
    expect(count('b')).toBe(1)
  })

})

const replaced = vi.fn()
function Probe({ useChatContentInfo }: PropsRuntime<'oa.chat.content'>) {
  const info = useChatContentInfo()
  return <button onClick={() => { void info.replaceTarget(state('b').target).then(replaced, replaced) }}>{JSON.stringify(info.target)}</button>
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
    await waitFor(() => { expect(replaced).toHaveBeenCalledWith({ status: 'written' }) })
    expect(count('b')).toBe(1)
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
  ctx.provide('permissionOptions', { read: () => [], subscribe: () => () => {} })
  ctx.provide('modelDirectories', {} as never)
  ctx.provide('sessionSources', { isKeptElsewhere: () => false, commandsRunning: createSnapshotStore(new Set()) } as never)
  ctx.provide('remote.models', {} as never)
  ctx.provide('remote.permissionPresets', {} as never)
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
    await runtime.sessions.updateSummary('a', { displayTitle: '同名对话', updatedAt: 42 })
    await runtime.sessions.updateSummary('b', { displayTitle: '同名对话', updatedAt: 20 })
    await runtime.workspaces.update((draft) => {
      draft.items = ['北区 工作室', '南区 工作室'].map((title, index) => ({
        title, path: '/中文 目录/' + title, workspaceId: brandString<WorkspaceId>(title),
        sessionIds: [sid(index === 0 ? 'a' : 'b')], createdAt: '', updatedAt: '',
      }))
      draft.archivedSessionIds = [sid('child')]
    })
    // The recent Sessions are listed in the Sessions panel the Sessions button opens (a card no longer lists them, K2).
    const choose = () => {
      runtime.renderSlot('oa.shell.bar.button', { edge: 'top' })
      runtime.renderSlot('shell.overlay', {})
      fireEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    }
    return { ...b, canvas, choose }
  }

  it('hands the Session a grid tab makes to CanvasModel without rebuilding the binding', async () => {
    const real = canvasHarness()
    const { runtime, count } = await recentBench(real)
    const counts: number[] = []
    // Each change of the count, not each notice: the history connection of the card in sight notifies on its own.
    onTestFinished(runtime.sessions.retainInfo(sid('a')).subscribe(() => {
      if (counts.at(-1) !== count('a')) counts.push(count('a'))
    }))
    const grid = await real.model.createCard({ userInitiated: true })
    if (grid.status !== 'opened') throw new Error('Missing grid card')
    const turning = real.model.convertGrid(grid.componentId, CHAT_KIND)
    await settle()
    const tab = real.model.drawn.getSnapshot().flatMap(card => card.tabs).find(item => item.kind === 'placeholder')
    if (tab?.kind !== 'placeholder') throw new Error('Missing tab being made')
    const atAbort = vi.fn(() => runtime.sessions.binding('a'))
    tab.placeholder.controller.signal.addEventListener('abort', atAbort, { once: true })
    const result = await turning
    if (result.status !== 'opened') throw new Error('Missing component')
    expect(atAbort).toHaveBeenCalledOnce()
    expect(atAbort.mock.results[0]?.value).toBe(runtime.sessions.binding('a'))
    expect(counts).toEqual([1])
    await real.model.close(result.cardId)
    expect(counts).toEqual([1, 0])
  })

  it('keeps the history of a conversation tab connected while its card is in sight, and lets it go when the card closes', async () => {
    const real = canvasHarness()
    const { connectedInSight } = await recentBench(real)
    const grid = await real.model.createCard({ userInitiated: true })
    if (grid.status !== 'opened') throw new Error('Missing grid card')
    const result = await real.model.convertGrid(grid.componentId, CHAT_KIND)
    if (result.status !== 'opened') throw new Error('Missing component')
    await settle()
    expect(real.model.view.visible.getSnapshot().has(result.cardId)).toBe(true)
    expect(connectedInSight('a')).toBe(1)
    await real.model.close(result.cardId)
    expect(connectedInSight('a')).toBe(0)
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
      accepted: [{ scene: CHAT_SCENES.conversation, target: child }],
      declined: [{ scene: CHAT_SCENES.conversation, target: { target: { type: 'not-installed' } } } as never],
    })).toEqual([])
    await expect(abandonedStartLeavesNothing(type)).resolves.toBe(true)
  })

  it('holds a Session a grid tab makes continuously when the tab ends before publication', async () => {
    const { canvas, runtime, count } = await recentBench()
    const counts: number[] = []
    const stop = runtime.sessions.retainInfo(sid('a')).subscribe(() => counts.push(count('a')))
    onTestFinished(stop)
    const creation = canvas.startInGrid()
    const placeholder = [...canvas.pending.values()][0]!
    const atAbort = vi.fn(() => runtime.sessions.binding('a'))
    placeholder.signal.addEventListener('abort', atAbort, { once: true })
    await expect(creation).resolves.toMatchObject({ status: 'opened' })
    expect(counts).toEqual([1])
    expect(atAbort.mock.results[0]?.value).toBe(runtime.sessions.binding('a'))
    expect(count('a')).toBe(1)
  })

  it('releases a Session a grid tab made when the tab is withdrawn without publication', async () => {
    const { canvas, runtime, count } = await recentBench()
    canvas.withdrawSelection = true
    const counts: number[] = []
    onTestFinished(runtime.sessions.retainInfo(sid('a')).subscribe(() => counts.push(count('a'))))
    await expect(canvas.startInGrid()).resolves.toEqual({ status: 'cancelled' })
    expect(counts).toEqual([1, 0])
    expect(canvas.components.getSnapshot()).toHaveLength(0)
    expect(runtime.sessions.binding('a')).toBeUndefined()
  })

  it('orders non-blank conversations by activity and omits unused blanks', async () => {
    const { runtime, choose } = await recentBench()
    await runtime.sessions.add({ id: 'unused', summary: { blank: true, displayTitle: 'Unused blank', updatedAt: 100 } })
    await runtime.sessions.updateSummary('b', { updatedAt: 53 })
    choose()
    const titles = listedWorkspaces
    expect(titles()).toEqual(['南区 工作室', '北区 工作室'])
    expect(screen.queryByText('Unused blank')).toBeNull()
    await runtime.sessions.updateSummary('a', { updatedAt: 55 })
    expect(titles()).toEqual(['北区 工作室', '南区 工作室'])
  })

  it('filters by title and workspace only, never asks the Host to search contents, and leaves archived out of All', async () => {
    const { choose, runtime } = await recentBench()
    const search = vi.spyOn(runtime.sessions, 'search')
    choose()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '北区' } })
    expect(listedWorkspaces()).toEqual(['北区 工作室'])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Chat child' } })
    expect(screen.queryByRole('button', { name: /Chat child/ })).toBeNull()
    expect(search).not.toHaveBeenCalled()
  })

  it('filters identical titles by workspace and opens the chosen id instead of a blank', async () => {
    const { choose, count, connect, canvas } = await recentBench()
    choose()
    expect(screen.getAllByText('同名对话')).toHaveLength(2)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '南区' } })
    expect(screen.queryByText('北区 工作室')).toBeNull()
    fireEvent.click(sessionRowIn('南区 工作室'))
    await waitFor(() => { expect(canvas.components.getSnapshot()).toHaveLength(1) })
    expect(count('b')).toBe(1)
    expect(count('a')).toBe(0)
    expect(connect).not.toHaveBeenCalled()
  })

  it('folds a workspace group from its header and keeps the fold while the list stays open', async () => {
    const { choose } = await recentBench()
    choose()
    const header = within(screen.getByRole('group', { name: '北区 工作室' })).getByRole('button', { expanded: true })
    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(within(screen.getByRole('group', { name: '北区 工作室' })).queryByRole('button', { name: /同名对话/ })).toBeNull()
    expect(within(screen.getByRole('group', { name: '南区 工作室' })).getByRole('button', { name: /同名对话/ })).toBeDefined()
    fireEvent.click(header)
    expect(within(screen.getByRole('group', { name: '北区 工作室' })).getByRole('button', { name: /同名对话/ })).toBeDefined()
  })

  it('reveals a closed card and transfers focus', async () => {
    const { first, canvas, choose } = await recentBench()
    const original = await first()
    await canvas.close(original.cardId)
    const reveal = vi.spyOn(canvas, 'reveal')
    choose()
    expect(screen.getByLabelText('On this canvas')).toBeDefined()
    fireEvent.click(sessionRowIn('北区 工作室'))
    await waitFor(() => { expect(reveal).toHaveBeenCalled() })
    expect(canvas.focused.getSnapshot()).toEqual({ cardId: original.cardId, componentId: original.componentId })
    expect(reveal).toHaveBeenCalledExactlyOnceWith(original.componentId, { userInitiated: true, focus: true })
    expect(canvas.cards.getSnapshot()).toHaveLength(1)
    expect(canvas.cards.getSnapshot()[0]?.status).toBe('open')
  })

  it('restores an archived session from the Sessions panel and keeps the list usable after a refusal', async () => {
    const { runtime, unarchive, canvas } = await recentBench()
    runtime.renderSlot('oa.shell.bar.button', { edge: 'top' })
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

describe('「添加到对话…」 lists the conversations on the canvas and puts the file where the user picks (L4)', () => {
  const file = { source: 'reference', ref: '@"/w/a.ts"', label: 'a.ts', appearance: 'file', clipboardText: '@"/w/a.ts"' } as const

  async function withProvider() {
    const b = await bench()
    const attach = vi.fn(() => true)
    b.service.registerContentProvider({
      id: 'test-drafts', resolve: async () => 'mine', claimNow: () => 'mine',
      canAttach: target => target.type === 'session' && target.session !== 'b', attach,
    })
    const chooser = b.chatTargets.current
    if (chooser === undefined) throw new Error('the chat component registered no chooser')
    const choices = async () => (await chooser.choices(sid('a'), new AbortController().signal, { label: 'a.md' })) ?? []
    return { ...b, attach, choices, chooser }
  }

  it('keeps one menu row per conversation but accepts a drop on its other tab', async () => {
    const { canvas, first, choices, chooser, attach } = await withProvider()
    const opened = await first()
    const other = await canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state: state('child') }, userInitiated: true })
    if (other.status !== 'opened') throw new Error('Expected a second tab')
    await canvas.setState(other.componentId, state('a'))
    expect((await choices()).map(choice => choice.id)).toEqual([other.componentId, 'new'])
    const targets = await chooser.choices(undefined, new AbortController().signal, { label: 'a.ts' }, opened.componentId)
    const target = targets?.find(choice => choice.id === opened.componentId)
    expect(target).toBeDefined()
    await target?.add([file])
    expect(attach).toHaveBeenCalledOnce()
    expect(canvas.focused.getSnapshot()?.componentId).toBe(opened.componentId)
  })

  it('puts the one the focused card shows first, the rest from the top card down, and 新开一个对话 last', async () => {
    const { canvas, first, choices, chooser } = await withProvider()
    // 「添加到对话…」 itself takes the conversation icon, as the rows under it do.
    expect(chooser.icon).toEqual({ key: 'openatelier.canvas.kind', value: CHAT_KIND })
    const opened = await first()
    const other = await canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state: state('b') }, userInitiated: true })
    await canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state: state('child') }, userInitiated: false })
    const [b, child, a, fresh] = await choices()
    // b's card is focused; child's card is on top of a's.
    const ids = [b?.id, child?.id, a?.id, fresh?.id]
    expect(ids).toEqual([other.status === 'opened' ? other.componentId : '', canvas.components.getSnapshot()[2]?.id, opened.componentId, 'new'])
    // The first says which file goes where; the one the focused card shows is tagged, one that cannot take it says why.
    expect(b).toMatchObject({
      label: 'New session', disabled: true, disabledReason: 'Can’t take files now', headingBefore: { label: 'Add a.md to which chat' },
      note: 'Viewing', noteStyle: 'tag',
    })
    expect(child?.headingBefore).toBeUndefined()
    expect(child?.note).toBeUndefined()
    expect(a).toMatchObject({ icon: { key: 'openatelier.canvas.kind', value: CHAT_KIND } })
    expect(a?.disabled).toBeUndefined()
    expect(fresh).toMatchObject({
      label: 'New conversation', separatorBefore: true, icon: { key: 'openatelier.brand.icon', value: 'general/add' },
    })
  })

  it('puts the file into the picked draft, brings its tab to the user and lists it first next time', async () => {
    const { canvas, first, choices, attach } = await withProvider()
    const opened = await first()
    await canvas.createCard({ first: { kind: CHAT_KIND, mode: 'state', state: state('b') }, userInitiated: true })
    const [, a] = await choices()
    await a?.add([file])
    expect(attach).toHaveBeenCalledWith(state('a').target, undefined, [file])
    expect(canvas.focused.getSnapshot()?.componentId).toBe(opened.componentId)
    canvas.focused.set(undefined)
    const [lastUsed] = await choices()
    expect(lastUsed).toMatchObject({ id: opened.componentId, note: 'Last used', noteStyle: 'tag' })
    attach.mockReturnValueOnce(false)
    await expect(a?.add([file])).rejects.toThrow('would not take the file')
  })

  it('opens a new conversation beside the focused card for 新开一个对话 and puts the file there', async () => {
    const { canvas, first, choices, attach, connect } = await withProvider()
    await first()
    connect.mockResolvedValueOnce(sid('child'))
    const fresh = (await choices()).at(-1)
    await fresh?.add([file])
    expect(attach).toHaveBeenLastCalledWith(state('child').target, undefined, [file])
    const child = canvas.components.getSnapshot().find(component => JSON.stringify(component.state).includes('child'))
    expect(canvas.focused.getSnapshot()?.componentId).toBe(child?.id)
  })
})
