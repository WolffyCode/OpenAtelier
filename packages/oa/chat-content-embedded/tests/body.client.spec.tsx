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
import { DIRECTORY_CHANGE_MS, type DirectoryLock } from '../src/client/directory-change.ts'
import { EmbeddedSessions, EmbeddedBody, ConversationPanel, type EmbeddedPanel } from '../src/client/body.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const workspace = brandString<WorkspaceId>('工作 目录')
const target = (id: string) => ({ type: 'session' as const, session: toOaSessionId(sid(id)) })

/** Nothing is under way, and every setting goes along. */
const directoryLock: DirectoryLock = { lock: () => () => {}, words: { busy: () => 'busy', changing: () => 'changing', tooLong: () => 'too long' } }
const carrySettings = vi.fn(() => Promise.resolve())

async function setup() {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  for (const id of ['old', 'new', 'late']) await runtime.sessions.add({ id })
  const select = vi.fn<ChatComponentService['switchWorkspace']>().mockResolvedValue(undefined)
  const focus = vi.fn()
  const notify = vi.fn()
  runtime.ctx.provide('chatComponent', { switchWorkspace: select } as never)
  runtime.ctx.provide('conversation', { input: { for: () => ({ focus, notify }) } } as never)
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
  return { sessions, info, select, count, lifetime, focus, focusRequest, runtime, notify }
}

it('cancels a change of directory when it is given up and when the tab closes', async () => {
  const { sessions, info, select, lifetime } = await setup()
  const request = { info, workspace, carrySettings, readyToMove: () => Promise.resolve(), moveDraft: vi.fn() }
  const givenUp = new AbortController()
  await sessions.switchWorkspace({ ...request, signal: givenUp.signal })
  await sessions.switchWorkspace({ ...request, signal: new AbortController().signal })
  const [first, second] = select.mock.calls.map(([call]) => call.signal)
  expect(select.mock.calls[0]?.[0]).toMatchObject(request)
  givenUp.abort()
  expect([first?.aborted, second?.aborted]).toEqual([true, false])
  lifetime.abort()
  expect(second?.aborted).toBe(true)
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
    acquire: sessions.acquire.bind(sessions), switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions), directoryLock, carrySettings,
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
    acquire: sessions.acquire.bind(sessions), switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions), directoryLock, carrySettings,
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
  const { sessions, info, focus } = await setup()
  const renderSlot = (_name: 'oa.chat.embedded.panel', { binding }: EmbeddedPanel) => {
    return <div key={binding.sessionId}>
      <div data-composer-input="" tabIndex={0} data-testid="input" />
      <input data-testid="other box" />
    </div>
  }
  let shown = info
  const props = {
    useChatContentInfo: () => shown, SessionProvider: Provider, renderSlot,
    acquire: sessions.acquire.bind(sessions), switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions), directoryLock, carrySettings,
  }
  const bodyProps = props as Parameters<typeof EmbeddedBody>[0]
  const view = render(<div><EmbeddedBody {...bodyProps} /><input data-testid="another card" /></div>)
  onTestFinished(() => { view.unmount() })
  const show = (id: string) => {
    shown = { ...info, target: target(id) }
    view.rerender(<div><EmbeddedBody {...bodyProps} /><input data-testid="another card" /></div>)
  }
  focus.mockClear()
  return { view, show, focus }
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
    acquire: sessions.acquire.bind(sessions), switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions), directoryLock, carrySettings,
  }
  const view = render(<EmbeddedBody {...props as Parameters<typeof EmbeddedBody>[0]} />)
  await waitFor(() => { expect(choose).toBeDefined() })
  await expect(choose?.(workspace, vi.fn())).rejects.toThrow('the directory is gone')
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'the directory is gone')
  expect(view.queryByRole('alert')).toBeNull()
})

it.each(['ends', 'has its tab closed', 'takes too long'])('has the draft wait for a word being spelled until it %s', async (outcome) => {
  const { sessions, info, select } = await setup()
  let panel: EmbeddedPanel | undefined
  const renderSlot = (_name: 'oa.chat.embedded.panel', given: EmbeddedPanel) => {
    panel = given
    return <div data-testid="input" />
  }
  const props = {
    useChatContentInfo: () => info, SessionProvider: Provider, renderSlot, tell: vi.fn(),
    acquire: sessions.acquire.bind(sessions), switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions), directoryLock, carrySettings,
  }
  const view = render(<EmbeddedBody {...props as Parameters<typeof EmbeddedBody>[0]} />)
  onTestFinished(() => { view.unmount() })
  await waitFor(() => { expect(panel).toBeDefined() })
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const moved = vi.fn()
  let isGivenUp: boolean | undefined
  select.mockImplementationOnce(async ({ readyToMove, signal }) => {
    await readyToMove()
    isGivenUp = signal.aborted
    moved()
  })
  fireEvent.compositionStart(view.getByTestId('input'))
  const picked = panel?.select(workspace, vi.fn()).catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(DIRECTORY_CHANGE_MS - 1)
  expect(moved).not.toHaveBeenCalled()
  if (outcome === 'ends') fireEvent.compositionEnd(view.getByTestId('input'))
  else if (outcome === 'has its tab closed') view.unmount()
  else await vi.advanceTimersByTimeAsync(1)
  const failure = await picked
  expect(moved).toHaveBeenCalledOnce()
  expect(isGivenUp).toBe(outcome === 'takes too long')
  expect(failure instanceof Error ? failure.message : undefined).toBe(outcome === 'takes too long' ? 'too long' : undefined)
})

it('ignores a directory whose project is made only after that was given up, and says so', async () => {
  const { sessions, info, select } = await setup()
  const tell = vi.fn()
  let panel: EmbeddedPanel | undefined
  const renderSlot = (_name: 'oa.chat.embedded.panel', given: EmbeddedPanel) => {
    panel = given
    return null
  }
  const props = {
    useChatContentInfo: () => info, SessionProvider: Provider, renderSlot, tell,
    acquire: sessions.acquire.bind(sessions), switchWorkspace: sessions.switchWorkspace.bind(sessions),
    focus: sessions.focus.bind(sessions), directoryLock, carrySettings,
  }
  render(<EmbeddedBody {...props as Parameters<typeof EmbeddedBody>[0]} />)
  await waitFor(() => { expect(panel).toBeDefined() })
  await expect(panel?.directoryGiven(Promise.resolve())).resolves.toBe(true)
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const waiting = panel?.directoryGiven(new Promise(() => {}))
  await vi.advanceTimersByTimeAsync(DIRECTORY_CHANGE_MS)
  await expect(waiting).resolves.toBe(false)
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'too long')
  expect(select).not.toHaveBeenCalled()
})

it('passes the actual instance and visibility to the factory and assigns workspace selection to the composer', async () => {
  const { info } = await setup()
  const renderFactorySlot = vi.fn(() => null)
  const select = vi.fn()
  const props = {
    sessionId: sid('old'), info, select, renderFactorySlot,
    useSession: () => ({ blank: true, openState: 'open' }),
    useConversation: () => ({ activeTargets: new Set() }),
    useSessions: () => true, useInput: () => '',
  }
  render(<ConversationPanel {...props as Parameters<typeof ConversationPanel>[0]} />)
  // Vitest types its matchers as any; held as unknown it stays a matcher without an assertion.
  const anyFunction: unknown = expect.any(Function)
  expect(renderFactorySlot).toHaveBeenCalledWith('conversation.content', {
    variant: 'embedded', composerOwnsWorkspace: true, hero: true, phase: 'hero', onWorkspaceSelected: select,
    surface: { instance: 'tab', onScreen: info.component.visible, viewed: info.component.viewed },
  }, { slots: { views: anyFunction } })
})

it('tries another conversation after the embedded session could not be acquired', async () => {
  const { info, sessions, focus } = await setup()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  const view = (name: string) => {
    const shown = { ...info, target: target(name) }
    const props = {
      useChatContentInfo: () => shown, SessionProvider: Provider, renderSlot: () => <span>ready</span>,
      acquire: (current: ChatContentInfo) => {
        if (current.target.session === target('old').session) throw new Error('failed to acquire')
        return sessions.acquire(current)
      },
      switchWorkspace: sessions.switchWorkspace.bind(sessions), focus, tell: vi.fn(), directoryLock, carrySettings,
      translate: (key: string) => key,
    }
    return <EmbeddedBody {...props as Parameters<typeof EmbeddedBody>[0]} />
  }
  const mounted = render(view('old'))
  expect(mounted.getByRole('alert').textContent).toContain('conversationFailed')
  mounted.rerender(view('new'))
  expect(mounted.getByText('ready')).toBeDefined()
})

it('keeps a panel failure inside the shared panel registration until a retry', async () => {
  const { info } = await setup()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  let broken = true
  const props = {
    sessionId: sid('old'), info, select: vi.fn(), translate: (key: string) => key,
    renderFactorySlot: () => <span>panel recovered</span>,
    useInput: () => {
      if (broken) throw new Error('forge links failed')
      return ''
    },
    useSession: () => ({ blank: true, openState: 'open' }),
    useConversation: () => ({ activeTargets: new Set() }),
    useSessions: () => true,
  }
  const mounted = render(<ConversationPanel {...props as Parameters<typeof ConversationPanel>[0]} />)
  broken = false
  fireEvent.click(mounted.getByRole('button', { name: 'reopenConversation' }))
  expect(mounted.getByText('panel recovered')).toBeDefined()
})
