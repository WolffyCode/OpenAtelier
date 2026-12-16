// @vitest-environment jsdom
/** The island's Sessions item counts unread completions outside the archive and shows them on its corner. */
import { cleanup, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { IslandSessions } from '../src/client/island.tsx'
import { recentSessions } from '../src/client/recent.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const unread = (completionUnread: boolean): SessionStatus => ({
  running: false, pendingInteraction: undefined, completionUnread, completionFailed: false,
})

function catalog() {
  const status = createSnapshotStore<SessionStatusSnapshot>(new Map())
  const workspaces = createSnapshotStore<{ items: never[]; archivedSessionIds: SessionId[] }>({ items: [], archivedSessionIds: [] })
  const ctx = {
    sessions: { list: createSnapshotStore({ ids: [], byId: {} }) },
    workspaces: { list: workspaces },
    uiSession: { sessionStatus: status },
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

it('shows the count on the Sessions icon only while something is unread', () => {
  const { recent, status } = catalog()
  const count = recent.unreadCount
  const useUnreadCount = <T,>(select: (value: number) => T): T => select(count.getSnapshot())
  const t = (key: string, params?: Record<string, unknown>) => key === 'sessionsUnread' ? `Sessions · ${String(params?.count)} unread` : 'Sessions'
  const view = render(<IslandSessions t={t} recent={recent} useUnreadCount={useUnreadCount} />)
  expect(screen.getByRole('button', { name: 'Sessions' }).textContent).toBe('')
  act(() => { status.set(new Map([[sid('a'), unread(true)]])) })
  view.rerender(<IslandSessions t={t} recent={recent} useUnreadCount={useUnreadCount} />)
  expect(screen.getByRole('button', { name: 'Sessions · 1 unread' }).textContent).toBe('1')
})
