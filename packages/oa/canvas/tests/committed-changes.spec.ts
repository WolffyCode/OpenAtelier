import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { cardPatchOf, committedChanges, isPinned, newComponentRecord, type StoredRecords } from '../src/records.ts'
import type { CanvasChange, CanvasId, CardId, CardRecord, ComponentId, ComponentRecord } from '../src/types.ts'

const id = brandString<CardId>('card')
const card: CardRecord = { id, canvasId: brandString<CanvasId>('canvas'), x: 1, y: 2, w: 30, h: 40, z: 0, status: 'open' }
const NOW = 77

function tab(name: string, order: number, cardId: CardId = id): ComponentRecord {
  return newComponentRecord({ id: brandString<ComponentId>(name), cardId, order, kind: 'k', state: name })
}

const [x, y, z] = [tab('x', 0), tab('y', 1), tab('z', 2)]

/** What is stored, as the settlement reads it. */
function stored(cards: readonly CardRecord[], components: readonly ComponentRecord[] = []): StoredRecords {
  return {
    card: cardId => cards.find(record => record.id === cardId),
    component: componentId => components.find(record => record.id === componentId),
    componentsOf: cardId => components.filter(record => record.cardId === cardId),
  }
}

function settle(changes: readonly CanvasChange[], records: StoredRecords) {
  return committedChanges(changes, records, NOW)
}

describe('pinning a card to the screen', () => {
  const pinned = { x: 40, y: 60, w: 300, h: 200 }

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

  it('closes the card with its last tab (0310 §3.1), and keeps it open while the window holds a placeholder there', () => {
    expect(settle([close(x)], stored([{ ...card, selected: x.id }], [x])))
      .toEqual([deleted(x), { type: 'card', value: { ...card, status: 'closed', closedAt: NOW } }])
    expect(settle([close(x, true)], stored([{ ...card, selected: x.id }], [x])))
      .toEqual([deleted(x), { type: 'card', value: card }])
  })

  it('settles each close against the ones before it in the same write', () => {
    expect(settle([close(x), close(y)], stored([{ ...card, selected: x.id }], [x, y])))
      .toEqual([
        deleted(x), { type: 'card', value: { ...card, selected: y.id } },
        deleted(y), { type: 'card', value: { ...card, status: 'closed', closedAt: NOW } },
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
