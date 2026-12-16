// @vitest-environment jsdom
/** The island's Sessions item counts unread completions outside the archive and shows them on its corner. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IslandSearch, IslandSessions } from '../src/client/island.tsx'
import { recentSessions } from '../src/client/recent.tsx'
import { sessionsPanelStore, type SessionsPanelState } from '../src/client/sessions-panel.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const unread = (completionUnread: boolean): SessionStatus => ({
  running: false, pendingInteraction: undefined, completionUnread, completionFailed: false,
})

const summary = (id: string) => ({ id: sid(id), displayTitle: id, blank: false, running: false, updatedAt: 0 })

function catalog() {
  const status = createSnapshotStore<SessionStatusSnapshot>(new Map())
  const workspaces = createSnapshotStore<{ items: never[]; archivedSessionIds: SessionId[] }>({ items: [], archivedSessionIds: [] })
  const ctx = {
    sessions: { list: createSnapshotStore({ ids: [sid('a'), sid('b'), sid('c')], byId: Object.fromEntries(['a', 'b', 'c'].map(id => [id, summary(id)])) }) },
    workspaces: { list: workspaces },
    uiSession: { sessionStatus: status, surfaces: { commandTarget: createSnapshotStore(undefined) } },
    remote: { $host: { home: '/home/test' } },
  }
  const sessions = { sessionsOnCanvas: createSnapshotStore(new Set()), openRecent: async () => false }
  const recent = recentSessions(ctx as never, sessions as never)
  return { recent, status, workspaces }
}

afterEach(() => { cleanup() })

it('counts unread completions and leaves archived sessions out', () => {
  const { recent, status, workspaces } = catalog()
  expect(recent.unreadCount.getSnapshot()).toBe(0)
  status.set(new Map([[sid('a'), unread(true)], [sid('b'), unread(true)], [sid('c'), unread(false)]]))
  expect(recent.unreadCount.getSnapshot()).toBe(2)
  workspaces.set({ items: [], archivedSessionIds: [sid('b')] })
  expect(recent.unreadCount.getSnapshot()).toBe(1)
})

it('shows the count on the Sessions icon only while something is unread and toggles the panel', () => {
  const { recent, status } = catalog()
  const panel = sessionsPanelStore()
  const count = recent.unreadCount
  const useUnreadCount = <T,>(select: (value: number) => T): T => select(count.getSnapshot())
  const useSessionsPanel = <T,>(select: (value: SessionsPanelState) => T): T => select(panel.store.getSnapshot())
  const t = (key: string, params?: Record<string, unknown>) => key === 'sessionsUnread' ? `Sessions · ${String(params?.count)} unread` : 'Sessions'
  const item = () => <IslandSessions t={t} togglePanel={panel.toggle} useUnreadCount={useUnreadCount} useSessionsPanel={useSessionsPanel} />
  const view = render(item())
  const button = screen.getByRole('button', { name: 'Sessions' })
  expect(button.textContent).toBe('')
  act(() => { status.set(new Map([[sid('a'), unread(true)]])) })
  view.rerender(item())
  expect(screen.getByRole('button', { name: 'Sessions · 1 unread' }).textContent).toBe('1')
  fireEvent.click(button)
  expect(panel.store.getSnapshot()).toEqual({ open: true, anchor: button })
  fireEvent.click(button)
  expect(panel.store.getSnapshot()).toEqual({ open: false })
})

it('opens and closes the search panel from its button, pressed while the panel is open, marked as its opener', () => {
  const isOpen = createSnapshotStore(false)
  const toggle = () => { isOpen.set(!isOpen.getSnapshot()) }
  const useSearchOpen = <T,>(select: (value: boolean) => T): T => select(isOpen.getSnapshot())
  const useSearchKeys = <T,>(select: (value: readonly never[]) => T): T => select([])
  const item = () => <IslandSearch t={key => key} toggle={toggle} useSearchOpen={useSearchOpen} useSearchKeys={useSearchKeys} />
  const view = render(item())
  const button = screen.getByRole('button', { name: /search/u })
  expect(button.getAttribute('aria-pressed')).toBe('false')
  expect(button.hasAttribute('data-oa-search-opener')).toBe(true)
  fireEvent.click(button)
  view.rerender(item())
  expect(isOpen.getSnapshot()).toBe(true)
  expect(button.getAttribute('aria-pressed')).toBe('true')
})
