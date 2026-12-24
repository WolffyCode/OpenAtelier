import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { cardPatchOf, committedChanges, isPinned, newComponentRecord, type StoredRecords } from '../src/records.ts'
import type { CanvasChange, CanvasDefaults, CanvasDefaultsFields, CanvasId, CanvasRecord, CardId, CardRecord, ComponentId, ComponentRecord } from '../src/types.ts'

const id = brandString<CardId>('card')
const card: CardRecord = { id, canvasId: brandString<CanvasId>('canvas'), x: 1, y: 2, w: 30, h: 40, z: 0, status: 'open' }
const NOW = 77

function tab(name: string, order: number, cardId: CardId = id): ComponentRecord {
  return newComponentRecord({ id: brandString<ComponentId>(name), cardId, order, kind: 'k', state: name })
}

const [x, y, z] = [tab('x', 0), tab('y', 1), tab('z', 2)]

/** What is stored, as the settlement reads it. */
function stored(
  cards: readonly CardRecord[], components: readonly ComponentRecord[] = [], canvases: readonly CanvasRecord[] = [],
  defaults?: CanvasDefaults,
): StoredRecords {
  return {
    canvas: canvasId => canvases.find(record => record.id === canvasId),
    canvases: () => canvases,
    card: cardId => cards.find(record => record.id === cardId),
    component: componentId => components.find(record => record.id === componentId),
    componentsOf: cardId => components.filter(record => record.cardId === cardId),
    defaults: () => defaults,
  }
}

function settle(changes: readonly CanvasChange[], records: StoredRecords) {
  return committedChanges(changes, records, NOW)
}

describe('pinning a card to the screen', () => {
  const pinned = { x: 40, y: 60, w: 300, h: 200, scale: 0.9 }

  it('stores the screen rectangle and takes it away again with null, the way every optional field goes', () => {
    const [pin] = settle([{ type: 'card-patch', id, fields: { pinned } }], stored([card]))
    expect(pin).toEqual({ type: 'card', value: { ...card, pinned } })
    const pinnedCard = { ...card, pinned }
    expect(isPinned(pinnedCard)).toBe(true)
    const [unpin] = settle([{ type: 'card-patch', id, fields: { x: 7, y: 8, w: 300, h: 200, pinned: null } }], stored([pinnedCard]))
    expect(unpin).toEqual({ type: 'card', value: { ...card, x: 7, y: 8, w: 300, h: 200 } })
    expect(unpin?.type === 'card' && Object.hasOwn(unpin.value, 'pinned')).toBe(false)
    expect(isPinned(card)).toBe(false)
  })

  it('keeps one window unpinning and another moving apart, and a late move never pins the card again', () => {
    const pinnedCard = { ...card, pinned }
    const seenByMover = cardPatchOf(card, { ...card, z: 4 })
    expect(seenByMover).toEqual({ z: 4 })
    const [unpinned] = settle([{ type: 'card-patch', id, fields: { pinned: null } }], stored([pinnedCard]))
    if (unpinned?.type !== 'card') throw new Error('expected a card')
    const [late] = settle([{ type: 'card-patch', id, fields: seenByMover }], stored([unpinned.value]))
    expect(late).toEqual({ type: 'card', value: { ...card, z: 4 } })
    expect(cardPatchOf(card, pinnedCard)).toEqual({ pinned })
    expect(cardPatchOf(pinnedCard, card)).toEqual({ pinned: null })
  })
})

describe('settling one write', () => {
  it('stores a new card and applies a patch to it later in the same write', () => {
    expect(settle([{ type: 'card', value: card }, { type: 'card-patch', id, fields: { x: 9 } }], stored([])))
      .toEqual([{ type: 'card', value: card }, { type: 'card', value: { ...card, x: 9 } }])
  })

  it('refuses a whole card over one that exists: a window sends the fields it changed', () => {
    expect(() => settle([{ type: 'card', value: { ...card, x: 5 } }], stored([card]))).toThrow('already exists')
  })

  it('refuses a patch of a card that is gone, or that moves a closed card without opening it', () => {
    expect(() => settle([{ type: 'card-patch', id, fields: { x: 9 } }], stored([]))).toThrow('is gone')
    const closed = { ...card, status: 'closed', closedAt: 5 } as const
    expect(() => settle([{ type: 'card-patch', id, fields: { x: 9 } }], stored([closed]))).toThrow('is closed')
    expect(settle([{ type: 'card-patch', id, fields: { x: 9, status: 'open', closedAt: null } }], stored([closed])))
      .toEqual([{ type: 'card', value: { ...card, x: 9 } }])
  })

  it('closes a card only through close-card, never by a patch', () => {
    expect(() => settle([{ type: 'card-patch', id, fields: { status: 'closed', closedAt: 1 } }], stored([card]))).toThrow('only by close-card')
  })

  it('selects only a tab of the card, one added earlier in the same write included', () => {
    const other = tab('other', 0, brandString<CardId>('elsewhere'))
    expect(() => settle([{ type: 'card-patch', id, fields: { selected: other.id } }], stored([card], [other]))).toThrow('has no tab')
    expect(() => settle([{ type: 'card-patch', id, fields: { selected: x.id } }], stored([card]))).toThrow('has no tab')
    expect(settle([{ type: 'component', value: x }, { type: 'card-patch', id, fields: { selected: x.id } }], stored([card])))
      .toEqual([{ type: 'component', value: x }, { type: 'card', value: { ...card, selected: x.id } }])
  })

  it('stores a new component only in a card that is there and not closed', () => {
    expect(() => settle([{ type: 'component', value: x }], stored([card], [x]))).toThrow('already exists')
    expect(() => settle([{ type: 'component', value: x }], stored([]))).toThrow('is gone')
    expect(() => settle([{ type: 'component', value: x }], stored([{ ...card, status: 'closed' }]))).toThrow('is closed')
    expect(settle([{ type: 'component', value: x }], stored([{ ...card, status: 'pending' }]))).toEqual([{ type: 'component', value: x }])
  })

  it('gives a new state to a component that is still there, and refuses one that is gone', () => {
    expect(settle([{ type: 'component-state', id: x.id, state: 'new' }], stored([card], [x])))
      .toEqual([{ type: 'component', value: { ...x, state: 'new' } }])
    expect(() => settle([{ type: 'component-state', id: x.id, state: 'new' }], stored([card]))).toThrow('is gone')
  })

  it('names a tab, gives it back its kind\'s name, and refuses an empty or too long name and a tab that is gone', () => {
    expect(settle([{ type: 'component-alias', id: x.id, alias: '笔记' }], stored([card], [x])))
      .toEqual([{ type: 'component', value: { ...x, alias: '笔记' } }])
    expect(settle([{ type: 'component-alias', id: x.id, alias: null }], stored([card], [{ ...x, alias: '笔记' }])))
      .toEqual([{ type: 'component', value: x }])
    expect(() => settle([{ type: 'component-alias', id: x.id, alias: '  ' }], stored([card], [x]))).toThrow('empty or too long')
    expect(() => settle([{ type: 'component-alias', id: x.id, alias: '字'.repeat(61) }], stored([card], [x]))).toThrow('empty or too long')
    expect(settle([{ type: 'component-alias', id: x.id, alias: '字'.repeat(60) }], stored([card], [x]))).toHaveLength(1)
    expect(() => settle([{ type: 'component-alias', id: x.id, alias: 'a' }], stored([card]))).toThrow('is gone')
  })

  it('patches only the fields that differ, and removes a cleared optional field', () => {
    expect(cardPatchOf({ ...card, status: 'closed', closedAt: 5 }, card)).toEqual({ status: 'open', closedAt: null })
  })
})

describe('closing a tab', () => {
  const close = (component: ComponentRecord, keepsCard = false): CanvasChange => ({ type: 'close-tab', id: component.id, keepsCard })
  const deleted = (component: ComponentRecord) => ({ type: 'delete', table: 'components', id: component.id })

  it('refuses a tab that is gone, or one whose card is not open: a closed card keeps its tabs', () => {
    expect(() => settle([close(x)], stored([card]))).toThrow('is gone')
    expect(() => settle([close(x)], stored([{ ...card, status: 'closed', closedAt: 1 }], [x, y]))).toThrow('is closed')
    expect(() => settle([close(x)], stored([{ ...card, status: 'pending' }], [x]))).toThrow('is pending')
  })

  it('only deletes a tab the card does not show', () => {
    expect(settle([close(x)], stored([{ ...card, selected: y.id }], [x, y]))).toEqual([deleted(x)])
  })

  it('shows the next tab after the closed one, else the one before', () => {
    expect(settle([close(y)], stored([{ ...card, selected: y.id }], [x, y, z])))
      .toEqual([deleted(y), { type: 'card', value: { ...card, selected: z.id } }])
    expect(settle([close(z)], stored([{ ...card, selected: z.id }], [x, y, z])))
      .toEqual([deleted(z), { type: 'card', value: { ...card, selected: y.id } }])
  })

  it('closes the card with its last tab as closing the card does, keeping the tab, and keeps it open while the window holds a placeholder there', () => {
    // The same close a close-card settles to, so reopening brings the tab and what it showed back.
    expect(settle([close(x)], stored([{ ...card, selected: x.id }], [x])))
      .toEqual(settle([{ type: 'close-card', id }], stored([{ ...card, selected: x.id }], [x])))
    expect(settle([close(x)], stored([{ ...card, selected: x.id }], [x])))
      .toEqual([{ type: 'card', value: { ...card, selected: x.id, status: 'closed', closedAt: NOW } }])
    expect(settle([close(x, true)], stored([{ ...card, selected: x.id }], [x])))
      .toEqual([deleted(x), { type: 'card', value: card }])
  })

  it('settles each close against the ones before it in the same write', () => {
    expect(settle([close(x), close(y)], stored([{ ...card, selected: x.id }], [x, y])))
      .toEqual([
        deleted(x), { type: 'card', value: { ...card, selected: y.id } },
        { type: 'card', value: { ...card, selected: y.id, status: 'closed', closedAt: NOW } },
      ])
  })
})

describe('closing a card', () => {
  const close: CanvasChange = { type: 'close-card', id }

  it('refuses a card that is gone or already closed', () => {
    expect(() => settle([close], stored([]))).toThrow('is gone')
    expect(() => settle([close], stored([{ ...card, status: 'closed', closedAt: 1 }]))).toThrow('is closed')
  })

  it('deletes a pending card with no tab, and keeps any other closed with its tabs', () => {
    expect(settle([close], stored([{ ...card, status: 'pending' }]))).toEqual([{ type: 'delete', table: 'cards', id }])
    expect(settle([close], stored([{ ...card, status: 'pending' }], [x])))
      .toEqual([{ type: 'card', value: { ...card, status: 'closed', closedAt: NOW } }])
    expect(settle([close], stored([{ ...card, selected: x.id }], [x])))
      .toEqual([{ type: 'card', value: { ...card, selected: x.id, status: 'closed', closedAt: NOW } }])
  })
})

describe('releasing a card written for a placeholder', () => {
  const release: CanvasChange = { type: 'release-card', id }

  it('deletes it while it is pending with no tab, and leaves an opened, closed or missing card alone', () => {
    expect(settle([release], stored([{ ...card, status: 'pending' }]))).toEqual([{ type: 'delete', table: 'cards', id }])
    expect(settle([release], stored([{ ...card, status: 'pending' }], [x]))).toEqual([])
    expect(settle([release], stored([{ ...card, selected: x.id }], [x]))).toEqual([])
    expect(settle([release], stored([{ ...card, status: 'closed', closedAt: 1 }]))).toEqual([])
    expect(settle([release], stored([]))).toEqual([])
  })
})

describe('moving a tab (merging cards, spec 4-09)', () => {
  const otherId = brandString<CardId>('other')
  const other: CardRecord = { ...card, id: otherId, x: 500, selected: brandString<ComponentId>('p') }
  const [p, q] = [tab('p', 0, otherId), tab('q', 1, otherId)]
  const move = (component: ComponentRecord, cardId: CardId, before: ComponentRecord | null = null): CanvasChange => (
    { type: 'move-tab', sourceId: component.cardId, id: component.id, cardId, before: before?.id ?? null }
  )
  const moved = (component: ComponentRecord, cardId: CardId, order: number) => (
    { type: 'component', value: { ...component, cardId, order } }
  )

  it('keeps distinct orders through 120 moves between the same two positions', () => {
    const tabs: [ComponentRecord, ComponentRecord, ComponentRecord, ComponentRecord] = [x, y, z, tab('last', 3)]
    for (let step = 0; step < 120; step += 1) {
      const [first, anchor, before, last] = tabs
      const changes = settle([move(last, id, before)], stored([card], tabs))
      const updated = new Map(tabs.map(item => [item.id, item]))
      for (const change of changes) {
        if (change.type !== 'component') throw new Error('unexpected change')
        updated.set(change.value.id, change.value)
      }
      const next = [...updated.values()].sort((a, b) => a.order - b.order)
      expect(new Set(next.map(item => item.order)).size).toBe(4)
      expect(next.map(item => item.id)).toEqual([first.id, anchor.id, last.id, before.id])
      tabs.splice(0, tabs.length, ...next)
    }
  })

  it('renumbers the target strip in the same move that hands over the last tab and its links', () => {
    const near = { ...q, order: 2 ** -21 }
    const source = { ...card, linkGroups: ['origin'] }
    const changes = settle([move(x, otherId, near)], stored([source, other], [x, p, near]))
    expect(changes).toEqual([
      moved(near, otherId, 2), moved(x, otherId, 1),
      { type: 'card', value: { ...other, linkGroups: ['origin'] } },
      { type: 'delete', table: 'cards', id },
    ])
  })

  it('refuses a tab that is gone, a card that is gone or not open, and a before that is not another tab of the card', () => {
    const records = stored([card, other], [x, y, p, q])
    expect(() => settle([move(z, otherId)], records)).toThrow('component z is gone')
    expect(() => settle([move(x, brandString<CardId>('nowhere'))], records)).toThrow('card nowhere is gone')
    expect(() => settle([move(x, otherId)], stored([card, { ...other, status: 'closed', closedAt: 1 }], [x, p]))).toThrow('is closed')
    expect(() => settle([move(x, otherId)], stored([{ ...card, status: 'pending' }, other], [x, p]))).toThrow('is pending')
    expect(() => settle([move(x, otherId, y)], records)).toThrow('has no other tab y')
    expect(() => settle([move(p, otherId, p)], records)).toThrow('has no other tab p')
  })

  it('puts the tab after the last one or between its new neighbours, without renumbering them', () => {
    const records = stored([{ ...card, selected: y.id }, other], [x, y, p, q])
    expect(settle([move(x, otherId)], records)).toEqual([moved(x, otherId, 2)])
    expect(settle([move(x, otherId, q)], records)).toEqual([moved(x, otherId, 0.5)])
    expect(settle([move(x, otherId, p)], records)).toEqual([moved(x, otherId, -1)])
    expect(settle([move(x, otherId)], stored([card, { ...card, id: otherId }], [x]))[0]).toEqual(moved(x, otherId, 0))
    // Within one card the strip is read without the moved tab: z goes to the front.
    expect(settle([move(z, id, x)], stored([card], [x, y, z]))).toEqual([moved(z, id, -1)])
  })

  it('moves the left card off a tab it showed, and deletes the card the last tab leaves', () => {
    expect(settle([move(x, otherId)], stored([{ ...card, selected: x.id }, other], [x, y, p])))
      .toEqual([moved(x, otherId, 1), { type: 'card', value: { ...card, selected: y.id } }])
    expect(settle([move(x, otherId)], stored([card, other], [x, p])))
      .toEqual([moved(x, otherId, 1), { type: 'delete', table: 'cards', id }])
  })

  it('merges a card in one write: every tab moves, the target shows the merged one and the merged card goes', () => {
    const records = stored([{ ...card, selected: y.id }, other], [x, y, p, q])
    expect(settle([move(x, otherId), move(y, otherId), { type: 'card-patch', id: otherId, fields: { selected: y.id, z: 9 } }], records))
      .toEqual([
        moved(x, otherId, 2),
        moved(y, otherId, 3), { type: 'delete', table: 'cards', id },
        { type: 'card', value: { ...other, selected: y.id, z: 9 } },
      ])
  })

  it('refuses the whole merge when one of its moves no longer fits', () => {
    // Another window closed the target's tab q meanwhile; the window still names it as the place to insert before.
    const records = stored([card, other], [x, y, p])
    expect(() => settle([move(x, otherId), move(y, otherId, q)], records)).toThrow('has no other tab q')
  })
})

describe('canvases: create, rename, move, delete into recently deleted, restore', () => {
  const canvasOf = (name: string, order: number, fields: Partial<CanvasRecord> = {}): CanvasRecord => ({
    id: brandString<CanvasId>(name), name, color: 'purple', order, status: 'open', ...fields,
  })
  const home = canvasOf('home', 0, { isDefault: true })
  const [a, b] = [canvasOf('a', 1), canvasOf('b', 2)]
  const canvasesOf = (...canvases: CanvasRecord[]) => stored([], [], canvases)
  it('renumbers open canvases together on a move or restore into a full gap', () => {
    const near = { ...a, order: Number.EPSILON }
    const expected = [{ type: 'canvas', value: { ...near, order: 2 } }, { type: 'canvas', value: { ...b, order: 1 } }]
    expect(settle([{ type: 'move-canvas', id: b.id, before: near.id }], canvasesOf(home, near, b))).toEqual(expected)
    const removed = { ...b, status: 'deleted' as const, deletedAt: 1, deletedIndex: 1 }
    expect(settle([{ type: 'restore-canvas', id: b.id }], canvasesOf(home, near, removed))).toEqual(expected)
  })
  const only = (changes: readonly CanvasChange[], records: StoredRecords): CanvasRecord => {
    const [change] = settle(changes, records)
    if (change?.type !== 'canvas') throw new Error('expected one canvas')
    return change.value
  }

  it('puts a new canvas after the last open one, never as the default, and refuses an id that exists', () => {
    const made = only([{ type: 'create-canvas', id: brandString<CanvasId>('new'), name: 'Canvas 4', color: 'blue' }], canvasesOf(home, a, b))
    expect(made).toEqual({ id: 'new', name: 'Canvas 4', color: 'blue', order: 3, status: 'open' })
    expect(() => settle([{ type: 'create-canvas', id: a.id, name: 'x', color: 'c' }], canvasesOf(home, a))).toThrow(/already exists/)
    expect(() => settle([{ type: 'create-canvas', id: brandString<CanvasId>('n'), name: ' ', color: 'c' }], canvasesOf(home))).toThrow(/needs a name/)
  })

  it('renames and recolors only what was sent, keeps a name, and lets the default canvas be renamed', () => {
    expect(only([{ type: 'canvas-patch', id: home.id, fields: { name: 'Release' } }], canvasesOf(home))).toEqual({ ...home, name: 'Release' })
    expect(only([{ type: 'canvas-patch', id: a.id, fields: { color: 'teal' } }], canvasesOf(a))).toEqual({ ...a, color: 'teal' })
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { name: '' } }], canvasesOf(a))).toThrow(/needs a name/)
    const gone = { ...a, status: 'deleted' as const, deletedAt: 1, deletedIndex: 1 }
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { name: 'x' } }], canvasesOf(gone))).toThrow(/is deleted/)
  })

  it('sets a bounded mode with the range it was switched to, takes it back with null, and only on an open canvas (S14)', () => {
    const fixed = { mode: 'fixed' as const, base: { left: 0, top: 6, right: 1376, bottom: 842 } }
    const bounded = only([{ type: 'canvas-patch', id: a.id, fields: { extent: fixed } }], canvasesOf(a))
    expect(bounded).toEqual({ ...a, extent: fixed })
    expect(only([{ type: 'canvas-patch', id: a.id, fields: { extent: null } }], canvasesOf(bounded))).toEqual(a)
    // A bounded range keeps the sides it has; another kind of side is not a range.
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { extent: { mode: 'free' as never, base: {} } } }], canvasesOf(a))).toThrow()
    const gone = { ...a, status: 'deleted' as const, deletedAt: 1, deletedIndex: 1 }
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { extent: fixed } }], canvasesOf(gone))).toThrow(/is deleted/)
  })

  it('keeps where a canvas\'s bar buttons are and whether its bars are hidden, back to the default with null (S11 1.4 第 6 条)', () => {
    const barLayout = {
      top: { start: [], end: ['settings'] }, left: { start: ['search'], end: [] },
      right: { start: [], end: [] }, bottom: { start: [], end: [] },
    }
    const moved = only([{ type: 'canvas-patch', id: a.id, fields: { barLayout, barsHidden: true } }], canvasesOf(a))
    expect(moved).toEqual({ ...a, barLayout, barsHidden: true })
    expect(only([{ type: 'canvas-patch', id: a.id, fields: { barLayout: null, barsHidden: null } }], canvasesOf(moved))).toEqual(a)
    // Not a layout, or one button in two places, is refused; so is a change to a deleted canvas.
    const twice = { ...barLayout, right: { start: ['search'], end: [] } }
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { barLayout: twice } }], canvasesOf(a))).toThrow()
    const noEdge = { top: barLayout.top } as never
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { barLayout: noEdge } }], canvasesOf(a))).toThrow()
    const emptyId = { ...barLayout, bottom: { start: [''], end: [] } }
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { barLayout: emptyId } }], canvasesOf(a))).toThrow()
    const gone = { ...a, status: 'deleted' as const, deletedAt: 1, deletedIndex: 1 }
    expect(() => settle([{ type: 'canvas-patch', id: a.id, fields: { barsHidden: true } }], canvasesOf(gone))).toThrow(/is deleted/)
  })

  it('makes a canvas in the range it is given, with no bars of its own', () => {
    const extent = { mode: 'right' as const, base: { left: 12, top: 38, bottom: 852 } }
    const made = only([{ type: 'create-canvas', id: brandString<CanvasId>('new'), name: 'B', color: 'blue', extent }], canvasesOf(home, a))
    expect(made).toEqual({ id: 'new', name: 'B', color: 'blue', order: 2, status: 'open', extent })
  })

  it('patches the defaults on their own, and has no record of them once they are as the software comes', () => {
    const none = { start: [], end: [] }
    const bars = (id: string) => ({ top: { start: [id], end: [] }, left: none, right: none, bottom: none })
    const now: CanvasDefaults = { id: 'new-canvas', mode: 'right', barLayout: bars('search') }
    const patch = (fields: CanvasDefaultsFields, defaults?: CanvasDefaults) =>
      settle([{ type: 'defaults-patch', fields }], stored([], [], [], defaults))
    expect(patch({ mode: 'right' })).toEqual([{ type: 'defaults', value: { id: 'new-canvas', mode: 'right' } }])
    expect(patch({ barLayout: bars('zoom') }, now)).toEqual([{ type: 'defaults', value: { ...now, barLayout: bars('zoom') } }])
    expect(patch({ mode: null }, now)).toEqual([{ type: 'defaults', value: { id: 'new-canvas', barLayout: bars('search') } }])
    expect(patch({ mode: null, barLayout: null }, now)).toEqual([{ type: 'delete', table: 'defaults', id: 'new-canvas' }])
    // Two patches in one write: the second sees the first.
    const both = settle([{ type: 'defaults-patch', fields: { mode: null } }, { type: 'defaults-patch', fields: { barLayout: null } }], stored([], [], [], now))
    expect(both.at(-1)).toEqual({ type: 'delete', table: 'defaults', id: 'new-canvas' })
  })

  it('moves one canvas between its new neighbours without renumbering the others, the default canvas too', () => {
    expect(only([{ type: 'move-canvas', id: b.id, before: a.id }], canvasesOf(home, a, b)).order).toBe(0.5)
    expect(only([{ type: 'move-canvas', id: home.id, before: null }], canvasesOf(home, a, b))).toEqual({ ...home, order: 3 })
    expect(only([{ type: 'move-canvas', id: b.id, before: home.id }], canvasesOf(home, a, b)).order).toBe(-1)
    expect(() => settle([{ type: 'move-canvas', id: a.id, before: a.id }], canvasesOf(home, a))).toThrow(/no other open canvas/)
  })

  it('deletes into recently deleted with its place remembered, and never deletes the default canvas', () => {
    expect(only([{ type: 'delete-canvas', id: b.id }], canvasesOf(home, a, b))).toEqual({ ...b, status: 'deleted', deletedAt: NOW, deletedIndex: 2 })
    expect(() => settle([{ type: 'delete-canvas', id: home.id }], canvasesOf(home, a))).toThrow(/default canvas/)
    const gone = { ...a, status: 'deleted' as const, deletedAt: 1, deletedIndex: 1 }
    expect(() => settle([{ type: 'delete-canvas', id: a.id }], canvasesOf(home, gone))).toThrow(/is deleted/)
  })

  it('restores a canvas to its place, or last when its place is gone, and refuses one that is not deleted', () => {
    const goneA = { ...a, status: 'deleted' as const, deletedAt: 1, deletedIndex: 1 }
    expect(only([{ type: 'restore-canvas', id: a.id }], canvasesOf(home, goneA, b))).toEqual({ ...a, order: 1 })
    const goneB = { ...b, status: 'deleted' as const, deletedAt: 1, deletedIndex: 2 }
    expect(only([{ type: 'restore-canvas', id: b.id }], canvasesOf(home, goneA, goneB)).order).toBe(1)
    expect(() => settle([{ type: 'restore-canvas', id: a.id }], canvasesOf(home, a))).toThrow(/is open/)
  })

  it('sees an earlier change of the same write: delete then restore lands where it was', () => {
    const changes = settle([{ type: 'delete-canvas', id: a.id }, { type: 'restore-canvas', id: a.id }], canvasesOf(home, a, b))
    expect(changes.at(-1)).toEqual({ type: 'canvas', value: { ...a, order: 1 } })
  })
})

describe('linkage: a tab\'s rules and the cards of its groups (S9)', () => {
  const target = brandString<CardId>('target')
  const other = brandString<CardId>('other')
  const linkedTo = (cardId: CardId): CardRecord => ({ ...card, id: cardId })
  const PRIMARY_SCENE = 'fixture/primary'
  const SECONDARY_SCENE = 'fixture/secondary'

  it('sets and takes back a tab\'s rules scene by scene, keeping the scenes a change does not name', () => {
    const [first] = settle([{ type: 'component-links', id: x.id, rules: { [PRIMARY_SCENE]: { choice: 'new' } } }], stored([card], [x]))
    expect(first).toEqual({ type: 'component', value: { ...x, linkRules: { [PRIMARY_SCENE]: { choice: 'new' } } } })
    const ruled = { ...x, linkRules: { [PRIMARY_SCENE]: { choice: 'new' as const }, [SECONDARY_SCENE]: { choice: 'pin' as const, group: 'g' } } }
    const [second] = settle([{ type: 'component-links', id: x.id, rules: { [SECONDARY_SCENE]: null } }], stored([card], [ruled]))
    expect(second).toEqual({ type: 'component', value: { ...x, linkRules: { [PRIMARY_SCENE]: { choice: 'new' } } } })
    const [last] = settle([{ type: 'component-links', id: x.id, rules: { [PRIMARY_SCENE]: null, [SECONDARY_SCENE]: null } }], stored([card], [ruled]))
    expect(last?.type === 'component' && Object.hasOwn(last.value, 'linkRules')).toBe(false)
  })

  it('refuses a pick of a card that is gone or on another canvas, and rules of a tab that is gone', () => {
    const elsewhere = { ...linkedTo(other), canvasId: brandString<CanvasId>('elsewhere') }
    const pick = (cardId: CardId): CanvasChange => ({ type: 'component-links', id: x.id, rules: { [PRIMARY_SCENE]: { choice: 'existing', cardId } } })
    expect(() => settle([pick(target)], stored([card], [x]))).toThrow('not a card of its canvas')
    expect(() => settle([pick(other)], stored([card, elsewhere], [x]))).toThrow('not a card of its canvas')
    expect(settle([pick(target)], stored([card, linkedTo(target)], [x]))).toHaveLength(1)
    expect(() => settle([{ type: 'component-links', id: y.id, rules: {} }], stored([card]))).toThrow('is gone')
  })

  it('hands the link groups of a card its last tab leaves to the card the tab goes to', () => {
    const groupCard = { ...linkedTo(other), linkGroups: ['g1', 'shared'] }
    const host = { ...linkedTo(target), linkGroups: ['shared'] }
    const last = tab('last', 0, other)
    const changes = settle([{ type: 'move-tab', sourceId: last.cardId, id: last.id, cardId: target, before: null }], stored([groupCard, host], [last]))
    expect(changes).toContainEqual({ type: 'card', value: { ...host, linkGroups: ['shared', 'g1'] } })
    expect(changes.at(-1)).toEqual({ type: 'delete', table: 'cards', id: other })
  })

  it('keeps where a tab was opened from when the tab moves to another card', () => {
    const opened = { ...tab('opened', 3), openedFrom: x.id }
    const move: CanvasChange = { type: 'move-tab', sourceId: opened.cardId, id: opened.id, cardId: target, before: null }
    const [moved] = settle([move], stored([card, linkedTo(target)], [x, opened]))
    const movedTab = moved?.type === 'component' ? moved.value : undefined
    expect(movedTab?.cardId).toBe(target)
    expect(movedTab?.openedFrom).toBe(x.id)
  })
})
