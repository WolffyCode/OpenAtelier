/** The cards tab (E4, S12 三, 卡片): open cards, focused last first; a card's tabs under it; ↩ goes to the card or tab. */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CanvasId } from '@openatelier/canvas/types'
import { cardsTab, focusOrder } from '../src/client/card-tab.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

const card = (id: string, componentIds: string[], status: 'open' | 'closed' = 'open', selected = componentIds[0]) => ({
  id, canvasId: 'c1', status, rect: { x: 0, y: 0, w: 100, h: 100 }, componentIds, selected, placed: true, z: 0,
})
const component = (id: string, cardId: string, kind: string, title: string) => ({
  id, cardId, kind, hostId: undefined, state: {}, title, status: 'open', openedFrom: undefined,
})

function tabWith() {
  const focused = createSnapshotStore<{ cardId: string; componentId: string } | undefined>(undefined)
  const cards = createSnapshotStore([card('a', ['a1']), card('b', ['b1', 'b2'], 'open', 'b2'), card('z', ['z1'], 'closed')])
  const components = createSnapshotStore([
    component('a1', 'a', 'chat', '修登录被踢出'), component('b1', 'b', 'note', 'Plan'), component('b2', 'b', 'chat', '补测试'),
    component('z1', 'z', 'chat', 'Closed'),
  ])
  const looks: Record<string, { label: () => string; glyph: string; color: string }> = {
    chat: { label: () => 'Chat', glyph: 'g-chat', color: 'sky' },
    note: { label: () => 'Note', glyph: 'g-note', color: 'apricot' },
  }
  const reveal = vi.fn(() => Promise.resolve({ status: 'revealed' }))
  // A conversation's tab shows its Session's title; a kind without one shows its name (the summary's title).
  const titleOf = (id: string) => id === 'a1' ? createSnapshotStore('canvas test reply') : undefined
  // The canvas names a card by its first tab that is not a grid (卡片实现规格 8.1).
  const names: Record<string, { name: string; namedBy: string }> = {
    a: { name: 'canvas test reply', namedBy: 'a1' }, b: { name: 'Plan 等 2 个', namedBy: 'b1' },
  }
  const cardNameOf = (id: string) => names[id]
  const ctx = { canvas: { focused, cards, components, kindOf: (kind: string) => looks[kind], titleOf, cardNameOf, reveal } }
  const focus = focusOrder(ctx as never)
  return { tab: cardsTab(ctx as never, t, focus.order), focused, cards, reveal, focus }
}

const scope = { canvasId: 'c1' as CanvasId }

describe('the cards tab', () => {
  it('lists the open cards under their names, with the kind of the tab that names them, a card\'s tabs under it', () => {
    const { tab } = tabWith()
    const items = tab.candidates(scope).getSnapshot()
    expect(items.map(item => item.keys)).toEqual([
      { title: 'canvas test reply', subtitle: 'Chat' },
      { title: 'Plan 等 2 个', subtitle: 'Note' },
    ])
    const tabs = tab.row(items[1]!).children ?? []
    expect(tabs.map(item => item.keys)).toEqual([{ title: 'Plan', subtitle: 'Note' }, { title: '补测试', subtitle: 'Chat' }])
    expect(tab.row(tabs[1]!)).toEqual({ icon: 'g-chat', right: [{ label: 'badge.current', tone: 'muted' }] })
    expect(tab.row(tabs[0]!)).toEqual({ icon: 'g-note' })
  })

  it('puts the card focused last first and marks the focused one current', () => {
    const { tab, focused } = tabWith()
    focused.set({ cardId: 'b', componentId: 'b2' })
    focused.set({ cardId: 'a', componentId: 'a1' })
    focused.set({ cardId: 'b', componentId: 'b1' })
    const items = tab.recent(scope)
    expect(items.map(item => item.id)).toEqual(['card:b', 'card:a'])
    expect(tab.row(items[0]!)).toMatchObject({ icon: 'g-note', stripe: 'var(--oa-hue-apricot)', right: [{ label: 'badge.current', tone: 'accent' }] })
    expect(tab.row(items[1]!).right).toBeUndefined()
  })

  it('goes to the card from a card row and to the tab from a tab row, as the user asked', () => {
    const { tab, reveal } = tabWith()
    const [first, second] = tab.candidates(scope).getSnapshot()
    expect(tab.open(first!, { into: 'newCard' })).toBeUndefined()
    expect(reveal).toHaveBeenLastCalledWith('a', { userInitiated: true, focus: true })
    tab.open(tab.row(second!).children![0]!, { into: 'newCard' })
    expect(reveal).toHaveBeenLastCalledWith('b1', { userInitiated: true, focus: true })
    expect(tab.describeOpen(first!, [])).toEqual({ icon: 'general/locate', text: 'describe.reveal {"name":"canvas test reply"}' })
  })

  it('says the canvas has no cards only while none is open', () => {
    const { tab, cards } = tabWith()
    expect(tab.emptyHint(scope)).toBeUndefined()
    cards.set([card('z', ['z1'], 'closed')])
    expect(tab.emptyHint(scope)).toBe('cards.empty')
  })

  it('stops following focus once disposed', () => {
    const { tab, focused, focus } = tabWith()
    focus.dispose()
    focused.set({ cardId: 'b', componentId: 'b2' })
    expect(tab.recent(scope).map(item => item.id)).toEqual(['card:a', 'card:b'])
  })
})
