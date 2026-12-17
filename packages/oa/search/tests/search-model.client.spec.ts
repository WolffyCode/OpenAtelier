/** The search panel's model (E4, S12): tabs in order, remembered text, recent rows, matching, steps and the canvas. */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { FocusTarget } from '@openatelier/canvas/client/contract'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/types'
import type { SearchItem, SearchProvider } from '../src/contract.ts'
import { SearchModel } from '../src/client/search-model.ts'

function memoryStorage() {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

const item = (id: string, title: string): SearchItem => ({ id, keys: { title } })

function provider(
  id: string, order: number | undefined, items: readonly SearchItem[], extra: Partial<SearchProvider> = {},
): SearchProvider {
  const candidates = createSnapshotStore(items)
  return {
    id, ...order === undefined ? {} : { order }, tab: () => id, placeholder: () => `search ${id}`,
    candidates: () => candidates, recent: () => items.slice(0, 1), row: () => ({ icon: 'g-note' }),
    openTargets: () => [], open: vi.fn(() => undefined), describeOpen: () => ({ icon: 'general/search', text: 'open' }), emptyHint: () => undefined,
    ...extra,
  }
}

const describePlace = (target: FocusTarget) => ({ glyph: 'g-chat' as const, name: target.componentId, where: 'left', state: 'In sight' })
const chooserCopy = (item: SearchItem, count: number) => ({ head: 'Already open', sub: `${item.keys.title} ×${String(count)}` })

function modelWith(storage = memoryStorage()) {
  const canvas = createSnapshotStore('canvas-1' as CanvasId)
  return { model: new SearchModel({ canvas, storage, describePlace, chooserCopy }), canvas, storage }
}

describe('the search panel', () => {
  it('orders tabs, opens on the tab used last with its text, and lists recent rows until something is typed', () => {
    const storage = memoryStorage()
    storage.setItem('openatelier.search.tab', 'cards')
    storage.setItem('openatelier.search.text.cards', 'pla')
    const { model } = modelWith(storage)
    model.register(provider('commands', 900, [item('c1', 'Close card')]))
    model.register(provider('cards', 400, [item('k1', 'Plan'), item('k2', 'Notes')]))
    model.register(provider('chat', 100, [item('s1', '修登录')]))
    model.open()
    const view = model.view.getSnapshot()
    expect(view.tabs.map(tab => tab.id)).toEqual(['chat', 'cards', 'commands'])
    expect(view).toMatchObject({ isOpen: true, tabId: 'cards', text: 'pla', placeholder: 'search cards' })
    expect(view.rows.map(row => row.item.id)).toEqual(['k1'])
    model.setText('')
    expect(model.view.getSnapshot().rows.map(row => row.item.id)).toEqual(['k1'])
    expect(storage.values.get('openatelier.search.text.cards')).toBe('')
  })

  it('turns tabs with Tab and ⇧Tab around the ends, keeping the text and searching it there', () => {
    const { model, storage } = modelWith()
    model.register(provider('chat', 100, [item('s1', '修登录')]))
    model.register(provider('cards', 400, [item('k1', '登录页')]))
    model.open()
    model.setText('dl')
    model.turnTab(-1)
    expect(model.view.getSnapshot()).toMatchObject({ tabId: 'cards', text: 'dl' })
    expect(model.view.getSnapshot().rows.map(row => row.item.id)).toEqual(['k1'])
    model.turnTab(1)
    expect(model.view.getSnapshot().tabId).toBe('chat')
    expect(storage.values.get('openatelier.search.tab')).toBe('chat')
  })

  it('moves and keeps the selection inside the rows, and opens the selected row then closes', () => {
    const { model } = modelWith()
    const chat = provider('chat', 100, [item('s1', 'a'), item('s2', 'b')], { recent: () => [item('s1', 'a'), item('s2', 'b')] })
    model.register(chat)
    model.open()
    model.moveSelection(5)
    expect(model.view.getSnapshot().selected).toBe(1)
    model.moveSelection(-9)
    expect(model.view.getSnapshot().selected).toBe(0)
    expect(model.selection()?.describe).toEqual({ icon: 'general/search', text: 'open' })
    model.openSelected({ into: 'newCard' })
    expect(chat.open).toHaveBeenCalledWith(item('s1', 'a'), { into: 'newCard' })
    expect(model.view.getSnapshot().isOpen).toBe(false)
  })

  it('hands an item back only to the tab it came from, also after turning tabs (SearchProvider)', () => {
    interface ChatItem extends SearchItem { readonly session: string }
    interface CardItem extends SearchItem { readonly cardId: string }
    const chatItems: readonly ChatItem[] = [{ id: 's1', keys: { title: '修登录' }, session: 'session-1' }]
    const cardItems: readonly CardItem[] = [{ id: 'k1', keys: { title: '登录页' }, cardId: 'card-1' }]
    const chatRow = vi.fn((_chat: ChatItem) => ({ icon: 'g-chat' as const }))
    const chatOpen = vi.fn((_chat: ChatItem) => undefined)
    const cardRow = vi.fn((_card: CardItem) => ({ icon: 'g-note' as const }))
    const cardOpen = vi.fn((_card: CardItem) => undefined)
    const chat: SearchProvider<ChatItem> = {
      ...provider('chat', 100, []), candidates: () => createSnapshotStore(chatItems), recent: () => chatItems,
      row: chatRow, open: chatOpen,
    }
    const cards: SearchProvider<CardItem> = {
      ...provider('cards', 400, []), candidates: () => createSnapshotStore(cardItems), recent: () => cardItems,
      row: cardRow, open: cardOpen,
    }
    const { model } = modelWith()
    model.register(chat)
    model.register(cards)
    model.open()
    model.turnTab(1)
    model.openSelected({ into: 'newCard' })
    model.open()
    model.turnTab(-1)
    model.openSelected({ into: 'newCard' })
    expect(cardOpen.mock.calls.map(([card]) => card.cardId)).toEqual(['card-1'])
    expect(chatOpen.mock.calls.map(([given]) => given.session)).toEqual(['session-1'])
    expect(chatRow.mock.calls.length).toBeGreaterThan(0)
    expect(cardRow.mock.calls.length).toBeGreaterThan(0)
    expect(chatRow.mock.calls.every(([given]) => chatItems.includes(given))).toBe(true)
    expect(cardRow.mock.calls.every(([given]) => cardItems.includes(given))).toBe(true)
  })

  it('opens a second step on the row it starts at, with its heading over the rows (S12 图 07)', () => {
    const { model } = modelWith()
    const modes = provider('modes', undefined, [item('free', 'Infinite'), item('right', 'Grow right'), item('down', 'Grow down')], {
      recent: () => [item('free', 'Infinite'), item('right', 'Grow right'), item('down', 'Grow down')],
    })
    model.register(provider('commands', 900, [item('mode', 'Change canvas mode')], {
      recent: () => [item('mode', 'Change canvas mode')],
      open: () => ({ title: 'Change canvas mode', provider: modes, heading: 'Now Infinite', startsAt: 'right' }),
    }))
    model.open()
    model.openSelected({ into: 'newCard' })
    expect(model.view.getSnapshot()).toMatchObject({ steps: ['Change canvas mode'], stepHeading: 'Now Infinite', selected: 1 })
    expect(model.selection()?.item.id).toBe('right')
  })

  it('goes on to a second step in the panel and back with Esc, then closes', () => {
    const { model } = modelWith()
    const canvases = provider('canvases', undefined, [item('cv2', 'Canvas 2')])
    model.register(provider('commands', 900, [item('switch', 'Switch canvas')], {
      recent: () => [item('switch', 'Switch canvas')],
      open: () => ({ title: 'Switch canvas', provider: canvases }),
    }))
    model.open()
    model.openSelected({ into: 'newCard' })
    expect(model.view.getSnapshot()).toMatchObject({ isOpen: true, steps: ['Switch canvas'], placeholder: 'search canvases' })
    model.turnTab(1)
    expect(model.view.getSnapshot().steps).toEqual(['Switch canvas'])
    model.escape()
    expect(model.view.getSnapshot()).toMatchObject({ isOpen: true, steps: [] })
    model.escape()
    expect(model.view.getSnapshot().isOpen).toBe(false)
  })

  it('searches again when the canvas shown changes, and shows the empty hint of a tab with nothing on it', () => {
    const { model, canvas } = modelWith()
    const hint = vi.fn((scope: { canvasId: CanvasId }) => (scope.canvasId === 'canvas-2' ? 'nothing here' : undefined))
    model.register(provider('chat', 100, [], { emptyHint: hint }))
    model.open()
    expect(model.view.getSnapshot().emptyHint).toBeUndefined()
    canvas.set('canvas-2' as CanvasId)
    expect(model.view.getSnapshot().emptyHint).toBe('nothing here')
  })

  it('drops a tab taken away and refuses one registered twice', () => {
    const { model } = modelWith()
    const release = model.register(provider('chat', 100, []))
    expect(() => model.register(provider('chat', 100, []))).toThrow('already registered')
    model.register(provider('cards', 400, []))
    model.open()
    release()
    expect(model.view.getSnapshot().tabs.map(tab => tab.id)).toEqual(['cards'])
    model.toggle()
    expect(model.view.getSnapshot().isOpen).toBe(false)
  })
})

describe('rows under rows (S12 三, 卡片)', () => {
  const cardA = item('a', 'Plan')
  const tabsOfA = [item('a1', '登录页'), item('a2', 'Notes')]
  const cardB = item('b', 'Archive')
  const withTabs = () => provider('cards', 400, [cardA, cardB], {
    recent: () => [cardA, cardB],
    row: card => ({ icon: 'general/layout', ...card === cardA ? { children: tabsOfA } : {} }),
  })

  it('lists every child under its item while nothing is typed, and selects children too', () => {
    const { model } = modelWith()
    model.register(withTabs())
    model.open()
    const rows = () => model.view.getSnapshot().rows.map(row => [row.item.id, row.depth])
    expect(rows()).toEqual([['a', 0], ['a1', 1], ['a2', 1], ['b', 0]])
    model.moveSelection(2)
    expect(model.selection()?.item.id).toBe('a2')
  })

  it('brings an item in for a child that matched, under it only the children that matched; an item that matched brings all', () => {
    const { model } = modelWith()
    model.register(withTabs())
    model.open()
    model.setText('dl')
    expect(model.view.getSnapshot().rows.map(row => [row.item.id, row.depth, row.title])).toEqual([
      ['a', 0, []], ['a1', 1, [{ start: 0, end: 2 }]],
    ])
    model.setText('plan')
    expect(model.view.getSnapshot().rows.map(row => row.item.id)).toEqual(['a', 'a1', 'a2'])
  })

  it('keeps the panel as it is when a row could not open', () => {
    const { model } = modelWith()
    const open = vi.fn(() => 'stay' as const)
    model.register(provider('commands', 900, [item('c1', 'Close card')], { open }))
    model.open()
    model.activate()
    expect(open).toHaveBeenCalledOnce()
    expect(model.view.getSnapshot().isOpen).toBe(true)
  })
})

describe('the「已经开着」chooser (S12 5.1)', () => {
  const place = (id: string): FocusTarget => ({ cardId: `card-${id}` as CardId, componentId: id as ComponentId })
  const openIn = [place('p1'), place('p2')]
  const rows = [item('s1', '修登录'), item('s2', 'Notes')]
  const withPlaces = (open = vi.fn(() => undefined)) => provider('chat', 100, rows, {
    recent: () => rows, openTargets: row => row.id === 's1' ? openIn : [], open,
  })

  it('opens a row open nowhere in a new card at once, and asks where for a row open already', () => {
    const { model } = modelWith()
    const open = vi.fn(() => undefined)
    model.register(withPlaces(open))
    model.open()
    model.moveSelection(1)
    model.activate()
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ id: 's2' }), { into: 'newCard' })
    model.open()
    model.activate()
    expect(model.view.getSnapshot().choice).toEqual({
      head: 'Already open', sub: '修登录 ×2', selected: 0,
      places: [{ glyph: 'g-chat', name: 'p1', where: 'left', state: 'In sight' }, { glyph: 'g-chat', name: 'p2', where: 'left', state: 'In sight' }],
    })
    expect(open).toHaveBeenCalledOnce()
  })

  it('goes where ↩ or a number says, a new card past the places, and selects the place gone to last next time', () => {
    const { model } = modelWith()
    const open = vi.fn(() => undefined)
    model.register(withPlaces(open))
    model.open()
    model.activate()
    model.moveSelection(1)
    model.activate()
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ id: 's1' }), { into: 'existing', target: openIn[1] })
    model.open()
    model.activate()
    expect(model.view.getSnapshot().choice?.selected).toBe(1)
    model.pickChoice(3)
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ id: 's1' }), { into: 'newCard' })
    expect(model.view.getSnapshot().isOpen).toBe(false)
  })

  it('goes back to the search on Esc and when the text changes, the panel staying open', () => {
    const { model } = modelWith()
    model.register(withPlaces())
    model.open()
    model.activate()
    model.escape()
    expect(model.view.getSnapshot()).toMatchObject({ isOpen: true, choice: undefined })
    model.activate()
    model.setText('n')
    expect(model.view.getSnapshot().choice).toBeUndefined()
    model.pickChoice(1)
    expect(model.view.getSnapshot().isOpen).toBe(true)
  })

  it('takes the tab\'s own head when it gives one', () => {
    const { model } = modelWith()
    model.register({ ...withPlaces(), chooserCopy: (_row, count) => ({ head: '去哪一张？', sub: `开在 ${String(count)} 张卡里` }) })
    model.open()
    model.activate()
    expect(model.view.getSnapshot().choice).toMatchObject({ head: '去哪一张？', sub: '开在 2 张卡里' })
  })
})
