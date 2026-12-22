// @vitest-environment jsdom
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ReactNode } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatComponentService, ChatContentInfo } from '@openatelier/component-chat/client/service'
import { CHAT_KIND } from '@openatelier/component-chat/contract'
import type { ComponentId, CardId } from '@openatelier/canvas/client/contract'
import { toOaSessionId } from '../src/session-ids.ts'
import { EmbeddedSessions, EmbeddedBody, ConversationPanel, type EmbeddedPanel } from '../src/client/body.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const workspace = brandString<WorkspaceId>('工作 目录')
const target = (id: string) => ({ type: 'session' as const, session: toOaSessionId(sid(id)) })

/** Settings that all go along. */
const settings = { carry: vi.fn(() => Promise.resolve()), catchUp: vi.fn(() => Promise.resolve<string | undefined>(undefined)) }

async function setup() {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  for (const id of ['old', 'new', 'late']) await runtime.sessions.add({ id })
  const select = vi.fn<ChatComponentService['switchWorkspace']>().mockResolvedValue(undefined)
  const focus = vi.fn()
  const notify = vi.fn()
  const input = createSnapshotStore({ phase: 'plain' })
  runtime.ctx.provide('chatComponent', { switchWorkspace: select } as never)
  runtime.ctx.provide('conversation', { input: { for: () => ({ focus, notify, state: input, holdSending: () => ({ end: () => undefined }) }) } } as never)
  const lifetime = new AbortController()
  const sessions = new EmbeddedSessions(runtime.ctx)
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
  return { sessions, info, select, count, lifetime, focus, focusRequest, runtime, notify, input }
}

it('cancels the previous selection and the current one when the tab closes', async () => {
  const { sessions, info, select, lifetime } = await setup()
  const pick = sessions.picker(info)
  const moveDraft = vi.fn()
  const carrySettings = vi.fn()
  await pick(workspace, { carrySettings, moveDraft })
  const first = select.mock.calls[0]![0]
  expect(first).toMatchObject({ info, workspace, carrySettings, moveDraft })
  expect(first.signal.aborted).toBe(false)
  await pick(workspace, { carrySettings, moveDraft })
  expect(first.signal.aborted).toBe(true)
  const second = select.mock.calls[1]![0]
  expect(second.signal.aborted).toBe(false)
  lifetime.abort()
  expect(second.signal.aborted).toBe(true)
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
    acquire: sessions.acquire.bind(sessions), picker: sessions.picker.bind(sessions),
    focus: sessions.focus.bind(sessions), places: sessions.places, carriedSettings: () => settings,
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
    acquire: sessions.acquire.bind(sessions), picker: sessions.picker.bind(sessions),
    focus: sessions.focus.bind(sessions), places: sessions.places, carriedSettings: () => settings,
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

/** A body whose conversation has a message input and another box, rebuilt for every Session as DSH rebuilds them. */
async function typing() {
  const { sessions, info, focus, select, notify, input } = await setup()
  let choose: EmbeddedPanel['select'] | undefined
  const renderSlot = (_name: 'oa.chat.embedded.panel', { select: given, binding }: EmbeddedPanel) => {
    choose = given
    return <div key={binding.sessionId}>
      <div data-composer-input="" tabIndex={0} data-testid="input" />
      <input data-testid="other box" />
    </div>
  }
  let shown = info
  const props = {
    useChatContentInfo: () => shown, SessionProvider: Provider, renderSlot,
    acquire: sessions.acquire.bind(sessions), picker: sessions.picker.bind(sessions),
    focus: sessions.focus.bind(sessions), places: sessions.places, carriedSettings: () => settings,
  }
  const bodyProps = props as Parameters<typeof EmbeddedBody>[0]
  const view = render(<div><EmbeddedBody {...bodyProps} /><input data-testid="another card" /></div>)
  onTestFinished(() => { view.unmount() })
  const show = (id: string) => {
    shown = { ...info, target: target(id) }
    view.rerender(<div><EmbeddedBody {...bodyProps} /><input data-testid="another card" /></div>)
  }
  focus.mockClear()
  const pick = (moveDraft: Parameters<EmbeddedPanel['select']>[1]) => choose?.(workspace, moveDraft)
  /** The new conversation is held from before the tab shows it. */
  const holdNew = () => {
    const reference = sessions.acquire({ ...info, target: target('new') })
    onTestFinished(() => { reference.release() })
  }
  return { view, show, focus, select, pick, notify, input, holdNew }
}

it('hands the keyboard to the input of the conversation that takes the place of the one typed in', async () => {
  const { view, show, focus } = await typing()
  const before = view.getByTestId('input')
  before.focus()
  show('new')
  expect(view.getByTestId('input')).not.toBe(before)
  expect(focus).toHaveBeenCalledExactlyOnceWith('tab')
})

it.each(['other box', 'another card'])('leaves the keyboard in %s when the conversation changes', async (place) => {
  const { view, show, focus } = await typing()
  view.getByTestId(place).focus()
  show('new')
  expect(focus).not.toHaveBeenCalled()
})

it('hands the draft over only once the word being spelled with an input method is done', async () => {
  const { view, select, pick } = await typing()
  select.mockImplementationOnce(async ({ moveDraft }) => { await moveDraft(sid('new'), sid('old')) })
  const moveDraft = vi.fn()
  fireEvent.compositionStart(view.getByTestId('input'))
  const picked = pick(moveDraft)
  await act(async () => { await Promise.resolve() })
  expect(select).toHaveBeenCalledOnce()
  expect(moveDraft).not.toHaveBeenCalled()
  fireEvent.compositionEnd(view.getByTestId('input'))
  await picked
  expect(moveDraft).toHaveBeenCalledExactlyOnceWith(sid('new'), sid('old'))
})

it('hands the draft over with a word half spelled once the message was sent, which locks the input', async () => {
  const { view, select, pick, input } = await typing()
  select.mockImplementationOnce(async ({ moveDraft }) => { await moveDraft(sid('new'), sid('old')) })
  const moveDraft = vi.fn()
  fireEvent.compositionStart(view.getByTestId('input'))
  const picked = pick(moveDraft)
  await act(async () => { await Promise.resolve() })
  expect(moveDraft).not.toHaveBeenCalled()
  input.set({ phase: 'sending' })
  await picked
  expect(moveDraft).toHaveBeenCalledOnce()
})

it('says above the new input what of the settings changed meanwhile did not come along', async () => {
  const { select, pick, notify, holdNew } = await typing()
  holdNew()
  select.mockImplementationOnce(async ({ moveDraft }) => { await moveDraft(sid('new'), sid('old')) })
  settings.catchUp.mockResolvedValueOnce('the mode did not come along')
  const moveDraft = vi.fn()
  await pick(moveDraft)
  expect(moveDraft).toHaveBeenCalledOnce()
  expect(notify).toHaveBeenCalledExactlyOnceWith('error', 'the mode did not come along', 'seen')
})

it('does not wait for a word whose tab was closed', async () => {
  const { view, select, pick } = await typing()
  select.mockImplementationOnce(async ({ moveDraft }) => { await moveDraft(sid('new'), sid('old')) })
  const moveDraft = vi.fn()
  fireEvent.compositionStart(view.getByTestId('input'))
  const picked = pick(moveDraft)
  view.unmount()
  await picked
  expect(moveDraft).toHaveBeenCalledOnce()
})

it('says above the composer that another directory could not be chosen, where it ends like any other notice', async () => {
  const { sessions, info, select } = await setup()
  select.mockRejectedValueOnce(new Error('the directory is gone'))
  const tell = vi.fn()
  let choose: EmbeddedPanel['select'] | undefined
  const renderSlot = (_name: 'oa.chat.embedded.panel', { select: given }: EmbeddedPanel) => {
    choose = given
    return null
  }
  const props = {
    useChatContentInfo: () => info, SessionProvider: Provider, renderSlot, tell,
    acquire: sessions.acquire.bind(sessions), picker: sessions.picker.bind(sessions),
    focus: sessions.focus.bind(sessions), places: sessions.places, carriedSettings: () => settings,
  }
  const view = render(<EmbeddedBody {...props as Parameters<typeof EmbeddedBody>[0]} />)
  await waitFor(() => { expect(choose).toBeDefined() })
  await expect(choose?.(workspace, vi.fn())).rejects.toThrow('the directory is gone')
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'the directory is gone')
  expect(view.queryByRole('alert')).toBeNull()
})

it('passes the actual instance and visibility to the factory and assigns workspace selection to the composer', async () => {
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
    variant: 'embedded', composerOwnsWorkspace: true, hero: true, phase: 'hero', onWorkspaceSelected: select,
    surface: { instance: 'tab', onScreen: info.component.visible, viewed: info.component.viewed },
  }, { slots: { views: anyFunction } })
})
