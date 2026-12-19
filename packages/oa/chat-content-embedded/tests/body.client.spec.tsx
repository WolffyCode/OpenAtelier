// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ReactNode } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatContentInfo } from '@openatelier/component-chat/client/contract'
import { CHAT_KIND } from '@openatelier/component-chat/client/contract'
import type { ComponentId, CardId } from '@openatelier/canvas/client/contract'
import { toOaSessionId } from '../src/session-ids.ts'
import { EmbeddedSessions, EmbeddedBody, ConversationPanel } from '../src/client/body.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const workspace = brandString<WorkspaceId>('工作 目录')
const target = (id: string) => ({ type: 'session' as const, session: toOaSessionId(sid(id)) })

async function setup() {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  for (const id of ['old', 'new', 'late']) await runtime.sessions.add({ id })
  const connect = vi.fn(async () => sid('new'))
  const focus = vi.fn()
  runtime.ctx.provide('uiWorkspace', { connectWorkspace: connect } as never)
  runtime.ctx.provide('chatComponent', { takenSessions: () => [target('old').session, target('reserved').session] } as never)
  runtime.ctx.provide('conversation', { input: { for: () => ({ focus }) } } as never)
  const lifetime = new AbortController()
  const sessions = new EmbeddedSessions(runtime.ctx)
  onTestFinished(() => { sessions.dispose() })
  const focusRequest = createSnapshotStore({ seq: 1, taken: 0 })
  const replace = vi.fn<ChatContentInfo['replaceTarget']>()
  const info: ChatContentInfo = {
    target: target('old'), host: undefined, replaceTarget: replace,
    focus: { claimFocus: vi.fn(), focusTaken: (seq) => { focusRequest.set({ seq, taken: seq }) } },
    component: {
      id: brandString<ComponentId>('tab'), cardId: brandString<CardId>('card'), hostId: undefined,
      state: { target: target('old') }, kind: CHAT_KIND, selected: createSnapshotStore(true), visible: createSnapshotStore(true),
      viewed: createSnapshotStore(false), focused: createSnapshotStore(false), focusRequest, signal: lifetime.signal,
    },
  }
  const count = (id: string) => runtime.sessions.retainInfo(sid(id)).getSnapshot().referenceCount
  return { sessions, info, connect, replace, count, lifetime, focus, focusRequest, runtime }
}

it('retains before moving and reuses exactly that reference after switching', async () => {
  const { sessions, info, replace, count, connect } = await setup()
  const original = sessions.acquire(info)
  const move = vi.fn(() => {
    expect(count('old')).toBe(1)
    expect(count('new')).toBe(1)
    expect(replace).not.toHaveBeenCalled()
  })
  await sessions.picker(info, new AbortController().signal)(workspace, move)
  expect(connect).toHaveBeenCalledExactlyOnceWith(workspace, { exclude: ['old', 'reserved'] })
  expect(move).toHaveBeenCalledExactlyOnceWith('new')
  expect(replace).toHaveBeenCalledExactlyOnceWith(target('new'))
  const next = sessions.acquire({ ...info, target: target('new') })
  expect(count('new')).toBe(1)
  original.release()
  next.release()
  expect(count('new')).toBe(0)
})

it.each(['connect', 'move'])('rolls back after %s fails', async (stage) => {
  const { sessions, info, connect, count, replace } = await setup()
  const old = sessions.acquire(info)
  const failure = new Error('failed ' + stage)
  if (stage === 'connect') connect.mockRejectedValueOnce(failure)
  const move = vi.fn(() => { throw failure })
  await expect(sessions.picker(info, new AbortController().signal)(workspace, move)).rejects.toBe(failure)
  expect(move).toHaveBeenCalledTimes(stage === 'move' ? 1 : 0)
  expect(count('old')).toBe(1)
  expect(count('new')).toBe(0)
  expect(replace).not.toHaveBeenCalled()
  old.release()
})

it('ignores a superseded directory and releases a pending transfer on close', async () => {
  const { sessions, info, connect, replace, lifetime, count } = await setup()
  const first = Promise.withResolvers<SessionId>()
  connect.mockImplementationOnce(() => first.promise)
  const select = sessions.picker(info, new AbortController().signal)
  const move = vi.fn()
  const late = select(brandString<WorkspaceId>('上一个'), move)
  await select(workspace, move)
  first.resolve(sid('late'))
  await late
  expect(move).toHaveBeenCalledExactlyOnceWith('new')
  expect(replace).toHaveBeenCalledExactlyOnceWith(target('new'))
  lifetime.abort()
  expect(count('late')).toBe(0)
  expect(count('new')).toBe(0)
})

it('restores parent routing before the catalog has its mode', async () => {
  const { sessions, info, runtime } = await setup()
  const reference = sessions.acquire({ ...info, target: { ...target('old'), parent: target('new').session } })
  expect(runtime.sessions.subagentAddress(sid('old'))).toEqual({
    childSessionId: 'old', parentSessionId: 'new', mode: 'unknown',
  })
  reference.release()
})

function Provider({ children }: { children: ReactNode }) {
  return <>{children}</>
}

it('takes a pending keyboard request once across remounts and ignores focus alone', async () => {
  const { sessions, info, focus, focusRequest, count } = await setup()
  const props = {
    useChatContentInfo: () => info, SessionProvider: Provider, renderSlot: () => null,
    acquire: sessions.acquire.bind(sessions), picker: sessions.picker.bind(sessions), focus: sessions.focus.bind(sessions),
  }
  const mount = () => render(<EmbeddedBody {...props as Parameters<typeof EmbeddedBody>[0]} />)
  const first = mount()
  await waitFor(() => { expect(focus).toHaveBeenCalledOnce() })
  expect(focusRequest.getSnapshot().taken).toBe(1)
  first.unmount()
  await act(async () => { await Promise.resolve() })
  expect(count('old')).toBe(0)
  const second = mount()
  await act(async () => { await Promise.resolve() })
  expect(focus).toHaveBeenCalledOnce()
  act(() => { focusRequest.set({ seq: 2, taken: 1 }) })
  expect(focus).toHaveBeenCalledTimes(2)
  second.unmount()
})

it('keeps the session open for a body of the same session mounted in the same commit (a tab moved to another card)', async () => {
  const { sessions, info, count, runtime } = await setup()
  const props = {
    useChatContentInfo: () => info, SessionProvider: Provider, renderSlot: () => null,
    acquire: sessions.acquire.bind(sessions), picker: sessions.picker.bind(sessions), focus: sessions.focus.bind(sessions),
  }
  const Body = EmbeddedBody as (props: unknown) => ReactNode
  const view = render(<div><Body key='old-card' {...props} /></div>)
  await act(async () => { await Promise.resolve() })
  const scopeBefore = runtime.sessions.binding(sid('old'))?.ctx
  view.rerender(<div><Body key='new-card' {...props} /></div>)
  await act(async () => { await Promise.resolve() })
  expect(count('old')).toBe(1)
  expect(runtime.sessions.binding(sid('old'))?.ctx).toBe(scopeBefore)
  view.unmount()
  await act(async () => { await Promise.resolve() })
  expect(count('old')).toBe(0)
})

it('passes the actual instance and visibility to the factory and keeps the hero directory picker', async () => {
  const { info } = await setup()
  const renderFactorySlot = vi.fn(() => null)
  const select = vi.fn()
  const props = {
    sessionId: sid('old'), info, select, renderFactorySlot,
    useSession: () => ({ blank: true, openState: 'open' }),
    useConversation: () => ({ activeTargets: new Set() }),
    useSessions: () => true,
  }
  render(<ConversationPanel {...props as Parameters<typeof ConversationPanel>[0]} />)
  // Vitest types its matchers as any; held as unknown it stays a matcher without an assertion.
  const anyFunction: unknown = expect.any(Function)
  expect(renderFactorySlot).toHaveBeenCalledWith('conversation.content', {
    variant: 'embedded', hero: true, phase: 'hero', onWorkspaceSelected: select,
    surface: { instance: 'tab', onScreen: info.component.visible, viewed: info.component.viewed },
  }, { slots: { views: anyFunction } })
})
