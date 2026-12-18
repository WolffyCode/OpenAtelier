// @vitest-environment jsdom
/** The conversation buttons on the bars: Sessions turns an arc while a Session runs and never counts, search toggles its panel. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SearchButton, SessionsButton } from '../src/client/bar-buttons.tsx'
import { recentSessions } from '../src/client/recent.tsx'
import { sessionsPanelStore, type SessionsPanelState } from '../src/client/sessions-panel.tsx'

const sid = (id: string) => brandString<SessionId>(id)
const status = (running: boolean, completionUnread = false): SessionStatus => ({
  running, pendingInteraction: undefined, completionUnread, completionFailed: false,
})

const summary = (id: string) => ({ id: sid(id), displayTitle: id, blank: false, running: false, updatedAt: 0 })

function catalog() {
  const statuses = createSnapshotStore<SessionStatusSnapshot>(new Map())
  const workspaces = createSnapshotStore<{ items: never[]; archivedSessionIds: SessionId[] }>({ items: [], archivedSessionIds: [] })
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const ctx = {
    sessions: { list: createSnapshotStore({ ids: [sid('a'), sid('b'), sid('c')], byId: Object.fromEntries(['a', 'b', 'c'].map(id => [id, summary(id)])) }) },
    workspaces: { list: workspaces },
    uiSession: { sessionStatus: statuses, surfaces: { commandTarget: createSnapshotStore(undefined) } },
    remote: { $host: { home: '/home/test' } },
    hostStatus: { local: { status: link, reconnect: () => {} } },
  }
  const sessions = { sessionsOnCanvas: createSnapshotStore(new Set()), openRecent: async () => false }
  const recent = recentSessions(ctx as never, sessions as never)
  return { recent, statuses, workspaces, link }
}

afterEach(() => { cleanup() })

it('tells whether a Session runs, leaving archived sessions out', () => {
  const { recent, statuses, workspaces } = catalog()
  expect(recent.anyRunning.getSnapshot()).toBe(false)
  statuses.set(new Map([[sid('a'), status(false, true)], [sid('b'), status(true)]]))
  expect(recent.anyRunning.getSnapshot()).toBe(true)
  workspaces.set({ items: [], archivedSessionIds: [sid('b')] })
  expect(recent.anyRunning.getSnapshot()).toBe(false)
})

it('does not turn its arc while the backend is not linked, nobody knowing what still runs (S16 一)', () => {
  const { recent, statuses, link } = catalog()
  statuses.set(new Map([[sid('a'), status(true)]]))
  expect(recent.anyRunning.getSnapshot()).toBe(true)
  link.set({ state: 'reconnecting', since: 1 })
  expect(recent.anyRunning.getSnapshot()).toBe(false)
  link.set({ state: 'connected', since: 2 })
  expect(recent.anyRunning.getSnapshot()).toBe(true)
})

it('turns its arc while a Session runs, never shows a count, toggles the panel and names itself toward the canvas', () => {
  const { recent, statuses } = catalog()
  const panel = sessionsPanelStore()
  const useAnyRunning = <T,>(select: (value: boolean) => T): T => select(recent.anyRunning.getSnapshot())
  const useSessionsPanel = <T,>(select: (value: SessionsPanelState) => T): T => select(panel.store.getSnapshot())
  const item = (edge: 'top' | 'left') =>
    <SessionsButton edge={edge} segment='start' t={() => 'Sessions'} togglePanel={panel.toggle} useAnyRunning={useAnyRunning} useSessionsPanel={useSessionsPanel} />
  const view = render(item('top'))
  const button = screen.getByRole('button', { name: 'Sessions' })
  expect(button.hasAttribute('data-oa-running')).toBe(false)
  act(() => { statuses.set(new Map([[sid('a'), status(true, true)]])) })
  view.rerender(item('top'))
  expect(button.hasAttribute('data-oa-running')).toBe(true)
  expect(button.textContent).toBe('')
  fireEvent.keyDown(document.body, { key: 'Tab' })
  fireEvent.focus(button)
  expect(screen.getByRole('tooltip').dataset.side).toBe('bottom')
  fireEvent.blur(button)
  view.rerender(item('left'))
  fireEvent.focus(button)
  expect(screen.getByRole('tooltip').dataset.side).toBe('right')
  fireEvent.blur(button)
  fireEvent.click(button)
  expect(panel.store.getSnapshot()).toEqual({ open: true, anchor: button })
  fireEvent.click(button)
  expect(panel.store.getSnapshot()).toEqual({ open: false })
})

it('draws search in the top bar\'s centre as a field and opens and closes the panel from it, pressed while open, marked as its opener', () => {
  const isOpen = createSnapshotStore(false)
  const toggle = () => { isOpen.set(!isOpen.getSnapshot()) }
  const useSearchOpen = <T,>(select: (value: boolean) => T): T => select(isOpen.getSnapshot())
  const useSearchKeys = <T,>(select: (value: readonly never[]) => T): T => select([])
  const item = () => <SearchButton
    edge='top' segment='centre' t={(key: string) => key} toggle={toggle} useSearchOpen={useSearchOpen} useSearchKeys={useSearchKeys}
  />
  const view = render(item())
  const button = screen.getByRole('button', { name: /search/u })
  // The faint word stands in the field (S11 1.2).
  expect(button.textContent).toBe('search')
  expect(button.hasAttribute('data-oa-bar-icon-button')).toBe(false)
  expect(button.getAttribute('aria-pressed')).toBe('false')
  expect(button.hasAttribute('data-oa-search-opener')).toBe(true)
  fireEvent.click(button)
  view.rerender(item())
  expect(isOpen.getSnapshot()).toBe(true)
  expect(button.getAttribute('aria-pressed')).toBe('true')
})

const OFF_CENTRE = [['left', 'start'], ['right', 'end'], ['top', 'end'], ['bottom', 'start']] as const

it.each(OFF_CENTRE)('draws search as the magnifier alone on the %s bar\'s %s, still the panel\'s opener', (edge, segment) => {
  const toggle = vi.fn()
  const useSearchOpen = <T,>(select: (value: boolean) => T): T => select(false)
  const useSearchKeys = <T,>(select: (value: readonly never[]) => T): T => select([])
  render(<SearchButton
    edge={edge} segment={segment} t={(key: string) => key} toggle={toggle} useSearchOpen={useSearchOpen} useSearchKeys={useSearchKeys}
  />)
  const button = screen.getByRole('button', { name: 'search' })
  expect(button.textContent).toBe('')
  expect(button.hasAttribute('data-oa-search-opener')).toBe(true)
  fireEvent.click(button)
  expect(toggle).toHaveBeenCalledOnce()
})
