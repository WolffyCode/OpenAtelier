/** The search panel's conversations tab (E4, S12 三, 对话): Sessions on this canvas, their state, where they are open. */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { conversationsTab } from '../src/client/search-provider.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

const session = (id: string, title: string, state: { running?: boolean; unread?: boolean; present?: boolean } = {}) => ({
  id, title, group: 'w', workspace: 'acme-api', path: '~/acme-api', updatedAt: 0, archived: false,
  running: state.running ?? false, unread: state.unread ?? false, present: state.present ?? true,
})

function tabWith() {
  const rows = createSnapshotStore([
    session('s1', '整理发版说明'), session('s2', '修登录被踢出', { unread: true }), session('s3', '补测试', { running: true }),
    session('s4', '别的画布上的', { present: false }),
  ])
  const places = new Map<string, { canvasId: string; cardId: string; componentId: string }[]>([
    ['s1', [{ canvasId: 'c1', cardId: 'k1', componentId: 'p1' }]],
    ['s2', [{ canvasId: 'c1', cardId: 'k2', componentId: 'p2' }, { canvasId: 'c1', cardId: 'k3', componentId: 'p3' },
      { canvasId: 'c2', cardId: 'k4', componentId: 'p4' }]],
  ])
  const reveal = vi.fn(() => Promise.resolve({ status: 'revealed' }))
  const open = vi.fn(() => Promise.resolve({ status: 'opened' }))
  const ctx = {
    canvas: {
      currentCanvas: createSnapshotStore('c1'),
      focused: createSnapshotStore({ cardId: 'k1', componentId: 'p1' }),
      placesOf: (request: { target: { target: { session: string } } }) =>
        createSnapshotStore(places.get(request.target.target.session) ?? []),
      reveal, open,
    },
  }
  const sessions = { sceneOf: (id: string) => ({ scene: 'openatelier.core/conversation', target: { target: { type: 'session', session: id } } }) }
  return { tab: conversationsTab(ctx as never, t, sessions as never, rows as never), rows, reveal, open }
}

const scope = { canvasId: 'c1' } as never

describe('the conversations tab', () => {
  it('lists the Sessions open on this canvas with their workspace, running and replied ones first while nothing is typed', () => {
    const { tab } = tabWith()
    expect(tab.candidates(scope).getSnapshot().map(item => item.keys)).toEqual([
      { title: '整理发版说明', subtitle: 'acme-api' }, { title: '修登录被踢出', subtitle: 'acme-api' }, { title: '补测试', subtitle: 'acme-api' },
    ])
    expect(tab.recent(scope).map(item => item.id)).toEqual(['s3', 's2', 's1'])
  })

  it('shows the state and how many cards show it here', () => {
    const { tab } = tabWith()
    const [quiet, replied, running] = tab.candidates(scope).getSnapshot()
    expect(tab.row(running!)).toEqual({ icon: 'spinner', isIconAccent: true, right: [{ label: 'state.running', tone: 'accent' }] })
    expect(tab.row(replied!)).toEqual({ icon: 'g-chat', isIconAccent: false, right: [
      { label: 'search.replied', tone: 'accent' }, { label: 'search.onCanvas {"count":2}', tone: 'secondary', icon: 'sync-cards' },
    ] })
    expect(tab.row(quiet!)).toEqual({ icon: 'g-chat', isIconAccent: false })
  })

  it('says where each is open on this canvas and what ↩ does', () => {
    const { tab } = tabWith()
    const [quiet, replied, running] = tab.candidates(scope).getSnapshot()
    expect(tab.openTargets(replied!)).toEqual([{ cardId: 'k2', componentId: 'p2' }, { cardId: 'k3', componentId: 'p3' }])
    expect(tab.describeOpen(replied!, tab.openTargets(replied!))).toBe('search.openChooseMany {"count":2}')
    expect(tab.describeOpen(quiet!, tab.openTargets(quiet!))).toBe('search.openChoose')
    expect(tab.describeOpen(running!, tab.openTargets(running!))).toBe('search.openNew')
  })

  it('goes to a card it is open in, or opens it in a new card beside the focused one', () => {
    const { tab, reveal, open } = tabWith()
    const [quiet, , running] = tab.candidates(scope).getSnapshot()
    expect(tab.open(quiet!, { into: 'existing', target: { cardId: 'k1', componentId: 'p1' } as never })).toBeUndefined()
    expect(reveal).toHaveBeenCalledWith('p1', { userInitiated: true, focus: true })
    tab.open(running!, { into: 'newCard' })
    expect(open).toHaveBeenCalledWith(
      { scene: 'openatelier.core/conversation', target: { target: { type: 'session', session: 's3' } } },
      { userInitiated: true, inNewCard: true, near: 'k1' },
    )
  })

  it('says the canvas holds no conversation only while it holds none', () => {
    const { tab, rows } = tabWith()
    expect(tab.emptyHint(scope)).toBeUndefined()
    rows.set([session('s4', '别的画布上的', { present: false })])
    expect(tab.emptyHint(scope)).toBe('search.empty')
  })
})
