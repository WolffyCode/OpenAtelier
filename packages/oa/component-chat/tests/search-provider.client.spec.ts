/** The search panel's conversations tab (E4, S12 三, 对话): Sessions on this canvas, their state, where they are open. */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import { zh } from '../src/client/locales.ts'
import { conversationsTab } from '../src/client/search-provider.ts'

const t = ((key: string, values?: Record<string, unknown>) => {
  if (key === 'search.placeholder') return zh[key]
  return values === undefined ? key : `${key} ${JSON.stringify(values)}`
}) as never

const session = (id: string, title: string, updatedAt: number, state: { running?: boolean; unread?: boolean } = {}) => ({
  id, title, group: 'w', workspace: 'acme-api', path: '~/acme-api', updatedAt, archived: false,
  running: state.running ?? false, unread: state.unread ?? false, present: true,
})

function tabWith() {
  const rows = createSnapshotStore([
    session('s1', '整理发版说明', 30), session('s2', '修登录被踢出', 20, { unread: true }), session('s3', '补测试', 10, { running: true }),
    session('s4', '别的画布上的', 40),
  ])
  // Open cards on this canvas: three Sessions with messages and a new one nothing was sent in yet (no row).
  const openSessions = createSnapshotStore(new Map([['s1', 'p1'], ['s2', 'p2'], ['s3', 'p5'], ['n1', 'p9']]))
  const places = new Map<string, { canvasId: string; cardId: string; componentId: string }[]>([
    ['s1', [{ canvasId: 'c1', cardId: 'k1', componentId: 'p1' }]],
    ['s2', [{ canvasId: 'c1', cardId: 'k2', componentId: 'p2' }, { canvasId: 'c1', cardId: 'k3', componentId: 'p3' },
      { canvasId: 'c2', cardId: 'k4', componentId: 'p4' }]],
  ])
  const reveal = vi.fn(() => Promise.resolve({ status: 'revealed' }))
  const open = vi.fn(() => Promise.resolve({ status: 'opened' }))
  const link = createSnapshotStore<{ state: string; since: number }>({ state: 'connected', since: 0 })
  const pluginIcons = new PluginIconRegistry()
  pluginIcons.register('@openatelier/component-chat', { glyph: 'g-chat', color: 'sky' })
  const ctx = {
    pluginIcons,
    hostStatus: { local: { status: link } },
    canvas: {
      currentCanvas: createSnapshotStore('c1'),
      focused: createSnapshotStore({ cardId: 'k1', componentId: 'p1' }),
      placesOf: (request: { target: { target: { session: string } } }) =>
        createSnapshotStore(places.get(request.target.target.session) ?? []),
      titleOf: (componentId: string) => componentId === 'p9' ? createSnapshotStore('新对话') : undefined,
      reveal, open,
    },
  }
  const sessions = { openSessions, sceneOf: (id: string) => ({ scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: id } } }) }
  return { tab: conversationsTab(ctx as never, t, sessions as never, rows as never), rows, openSessions, reveal, open, link }
}

const scope = { canvasId: 'c1' } as never

describe('the conversations tab', () => {
  it('lists every Session open in a card on this canvas, a new one without messages too, named as its tab is', () => {
    const { tab } = tabWith()
    expect(tab.placeholder()).toBe('搜对话')
    expect(tab.candidates(scope).getSnapshot().map(item => item.keys)).toEqual([
      { title: '新对话' }, { title: '整理发版说明', subtitle: 'acme-api' }, { title: '修登录被踢出', subtitle: 'acme-api' },
      { title: '补测试', subtitle: 'acme-api' },
    ])
    expect(tab.recent(scope).map(item => item.id)).toEqual(['s3', 's2', 'n1', 's1'])
  })

  it('shows the state and how many cards show it here', () => {
    const { tab } = tabWith()
    const [, quiet, replied, running] = tab.candidates(scope).getSnapshot()
    expect(tab.row(running!)).toEqual({ icon: 'spinner', isIconAccent: true, right: [{ label: 'state.running', tone: 'accent' }] })
    expect(tab.row(replied!)).toEqual({ icon: 'g-chat', isIconAccent: false, right: [
      { label: 'search.replied', tone: 'accent' }, { label: 'search.onCanvas {"count":2}', tone: 'secondary', icon: 'sync-cards' },
    ] })
    expect(tab.row(quiet!)).toEqual({ icon: 'g-chat', isIconAccent: false })
  })

  it('says where each is open on this canvas and what ↩ does', () => {
    const { tab } = tabWith()
    const [, quiet, replied, running] = tab.candidates(scope).getSnapshot()
    expect(tab.openTargets(replied!)).toEqual([{ cardId: 'k2', componentId: 'p2' }, { cardId: 'k3', componentId: 'p3' }])
    expect(tab.describeOpen(replied!, tab.openTargets(replied!))).toEqual({ icon: 'sync-cards', text: 'search.openChooseMany {"count":2}' })
    expect(tab.describeOpen(quiet!, tab.openTargets(quiet!))).toEqual({ icon: 'sync-cards', text: 'search.openChoose' })
    expect(tab.describeOpen(running!, tab.openTargets(running!))).toEqual({ icon: 'general/add', text: 'search.openNew' })
  })

  it('goes to a card it is open in, or opens it in a new card beside the focused one', () => {
    const { tab, reveal, open } = tabWith()
    const [, quiet, , running] = tab.candidates(scope).getSnapshot()
    expect(tab.open(quiet!, { into: 'existing', target: { cardId: 'k1', componentId: 'p1' } as never })).toBeUndefined()
    expect(reveal).toHaveBeenCalledWith('p1', { userInitiated: true, focus: true })
    tab.open(running!, { into: 'newCard' })
    expect(open).toHaveBeenCalledWith(
      { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: 's3' } } },
      { userInitiated: true, inNewCard: true, near: 'k1' },
    )
  })

  it('finds nothing while the backend is not reached, and says why; then finds again (S16 一)', () => {
    const { tab, link } = tabWith()
    link.set({ state: 'reconnecting', since: 1 })
    expect(tab.candidates(scope).getSnapshot()).toEqual([])
    expect(tab.emptyHint(scope)).toBe('search.offline')
    link.set({ state: 'connected', since: 2 })
    expect(tab.candidates(scope).getSnapshot().length).toBeGreaterThan(0)
    expect(tab.emptyHint(scope)).toBeUndefined()
  })

  it('says the canvas holds no conversation only while no conversation card is open on it', () => {
    const { tab, openSessions } = tabWith()
    openSessions.set(new Map([['n1', 'p9']]))
    expect(tab.emptyHint(scope)).toBeUndefined()
    openSessions.set(new Map())
    expect(tab.emptyHint(scope)).toBe('search.empty')
  })

  it('asks「去哪一张？」with how many cards show it', () => {
    const { tab } = tabWith()
    const replied = tab.candidates(scope).getSnapshot()[2]!
    expect(tab.chooserCopy?.(replied, 2)).toEqual({ head: 'search.choiceHead', sub: 'search.choiceSub {"count":2}' })
  })
})
