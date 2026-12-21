import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { WriteNumbering } from '../src/client/connection.ts'
import { CanvasRecords } from '../src/client/records.ts'
import { newComponentRecord } from '../src/records.ts'
import type { CanvasChange, CanvasId, CanvasRevision, CardId, CardRecord, ComponentId } from '../src/types.ts'
import { channelOf, NOWHERE_WAITING } from './support/waiting-writes.client.ts'

const canvasId = brandString<CanvasId>('canvas')
const cardId = brandString<CardId>('card')
const EMPTY = { canvases: [], cards: [], components: [] }

function card(x: number, fields: Partial<CardRecord> = {}): CardRecord {
  return { id: cardId, canvasId, x, y: 0, w: 10, h: 10, z: 0, status: 'open', ...fields }
}

/** The window's clock in these tests. */
const CLOSED_AT = 7

const at = (seq: number, epoch = 'run-1'): CanvasRevision => ({ epoch, seq })

/** Records whose sends wait until the test acknowledges or refuses them. */
function controlled() {
  const sends: { changes: readonly CanvasChange[]; answer: PromiseWithResolvers<CanvasRevision> }[] = []
  const records = new CanvasRecords(channelOf((changes) => {
    const answer = Promise.withResolvers<CanvasRevision>()
    sends.push({ changes, answer })
    return answer.promise
  }), () => CLOSED_AT, NOWHERE_WAITING)
  return { records, sends }
}

const xOf = (records: CanvasRecords): number | undefined => records.getSnapshot().cards.get(cardId)?.x

describe('browser canvas records', () => {
  it('replays a creation even when the restored baseline lost its right neighbour', async () => {
    const { records, sends } = controlled()
    const last = newComponentRecord({ id: brandString<ComponentId>('last'), cardId, order: 4, kind: 'k', state: null })
    const added = { ...last, id: brandString<ComponentId>('new'), order: 2 }
    records.replace({ ...EMPTY, cards: [card(0, { selected: last.id })], components: [last] }, at(1))
    const changes: CanvasChange[] = [
      { type: 'component', value: added },
      { type: 'move-tab', id: added.id, sourceId: cardId, cardId, before: brandString<ComponentId>('gone') },
      { type: 'card-patch', id: cardId, fields: { selected: added.id } },
    ]
    records.restore([{ changes }])
    expect(records.getSnapshot().components.get(added.id)?.order).toBeGreaterThan(last.order)
    expect(sends[0]?.changes).toEqual(changes)
    sends[0]?.answer.resolve(at(2))
    await Promise.resolve()
  })

  it('sends a write at once, without waiting for the one before it to be answered', () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    void records.write([{ type: 'card', value: card(1) }])
    void records.write([{ type: 'card', value: card(2) }])
    expect(sends.map(sent => sent.changes)).toEqual([
      [{ type: 'card-patch', id: cardId, fields: { x: 1 } }],
      [{ type: 'card-patch', id: cardId, fields: { x: 2 } }],
    ])
  })

  it('shows a write at once and lets it go once the commit holding it arrives', async () => {
    const { records, sends } = controlled()
    const listener = vi.fn()
    const unsubscribe = records.subscribe(listener)
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const written = records.write([{ type: 'card', value: card(1) }])
    expect(xOf(records)).toBe(1)
    await Promise.resolve()
    sends[0]?.answer.resolve(at(2))
    await written
    expect(xOf(records)).toBe(1)
    records.confirm({ type: 'card', value: card(1) }, at(2))
    records.confirm({ type: 'card', value: card(7) }, at(3))
    expect(xOf(records)).toBe(7)
    unsubscribe()
    records.confirm({ type: 'card', value: card(8) }, at(4))
    expect(listener).toHaveBeenCalledTimes(5)
  })

  it('keeps the object of a record the Host sends back unchanged, and takes a changed one', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const written = records.write([{ type: 'card', value: card(1) }])
    const shown = records.getSnapshot().cards.get(cardId)
    await Promise.resolve()
    sends[0]?.answer.resolve(at(2))
    await written
    records.confirm({ type: 'card', value: card(1) }, at(2))
    expect(records.getSnapshot().cards.get(cardId)).toBe(shown)
    records.confirm({ type: 'card', value: card(1, { z: 3 }) }, at(3))
    expect(records.getSnapshot().cards.get(cardId)).toEqual(card(1, { z: 3 }))
  })

  it('keeps its own write over a commit made before it, and shows a commit made after it', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const written = records.write([{ type: 'card', value: card(1) }])
    records.confirm({ type: 'card', value: card(5) }, at(2))
    expect(xOf(records)).toBe(1)
    await Promise.resolve()
    sends[0]?.answer.resolve(at(3))
    await written
    expect(xOf(records)).toBe(1)
    records.confirm({ type: 'card', value: card(1) }, at(3))
    records.confirm({ type: 'card', value: card(9) }, at(4))
    expect(xOf(records)).toBe(9)
  })

  it('lets a write go when a new baseline already holds it and its acknowledgement comes after (M5)', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const written = records.write([{ type: 'card', value: card(1) }])
    await Promise.resolve()
    records.replace({ ...EMPTY, cards: [card(1)] }, at(2))
    sends[0]?.answer.resolve(at(2))
    await written
    records.confirm({ type: 'card', value: card(2) }, at(3))
    expect(xOf(records)).toBe(2)
  })

  it('shows a newer value from another window held by a baseline as soon as its own older write is acknowledged', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const written = records.write([{ type: 'card', value: card(1) }])
    await Promise.resolve()
    records.replace({ ...EMPTY, cards: [card(5)] }, at(3))
    expect(xOf(records)).toBe(1)
    sends[0]?.answer.resolve(at(2))
    await written
    expect(xOf(records)).toBe(5)
  })

  it('lets a write go when its acknowledgement comes first and a new baseline holding it after', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const written = records.write([{ type: 'card', value: card(1) }])
    await Promise.resolve()
    sends[0]?.answer.resolve(at(2))
    await written
    records.replace({ ...EMPTY, cards: [card(1)] }, at(2))
    records.confirm({ type: 'card', value: card(2) }, at(3))
    expect(xOf(records)).toBe(2)
  })

  it('keeps an unacknowledged write over a baseline read before it, and lets acknowledged ones of an earlier Host run go', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const first = records.write([{ type: 'card', value: card(1) }])
    await Promise.resolve()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    expect(xOf(records)).toBe(1)
    sends[0]?.answer.resolve(at(2))
    await first
    expect(xOf(records)).toBe(1)
    const second = records.write([{ type: 'card', value: card(3) }])
    await Promise.resolve()
    await Promise.resolve()
    sends[1]?.answer.resolve(at(3))
    await second
    records.replace({ ...EMPTY, cards: [card(3)] }, at(0, 'run-2'))
    records.confirm({ type: 'card', value: card(4) }, at(1, 'run-2'))
    expect(xOf(records)).toBe(4)
  })

  it('keeps a write a restarted Host acknowledged before its first baseline arrives, then follows that run', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(1)] }, at(4))
    const written = records.write([{ type: 'card', value: card(53) }])
    await Promise.resolve()
    sends[0]?.answer.resolve(at(1, 'run-2'))
    await written
    expect(xOf(records)).toBe(53)
    records.replace({ ...EMPTY, cards: [card(53)] }, at(1, 'run-2'))
    expect(xOf(records)).toBe(53)
    records.confirm({ type: 'card', value: card(60) }, at(2, 'run-2'))
    expect(xOf(records)).toBe(60)
  })

  it('lets a write go that a run acknowledged when a later run shows up without that run\'s baseline ever arriving', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(1)] }, at(4))
    const written = records.write([{ type: 'card', value: card(53) }])
    await Promise.resolve()
    sends[0]?.answer.resolve(at(1, 'run-2'))
    await written
    records.replace({ ...EMPTY, cards: [card(53)] }, at(0, 'run-3'))
    records.confirm({ type: 'card', value: card(70) }, at(1, 'run-3'))
    expect(xOf(records)).toBe(70)
  })

  it('keeps a write acknowledged before any baseline until a baseline holding it arrives', async () => {
    const { records, sends } = controlled()
    const written = records.write([{ type: 'card', value: card(1) }])
    await Promise.resolve()
    sends[0]?.answer.resolve(at(2))
    await written
    expect(xOf(records)).toBe(1)
    records.replace({ ...EMPTY, cards: [card(1)] }, at(2))
    records.confirm({ type: 'card', value: card(6) }, at(3))
    expect(xOf(records)).toBe(6)
  })

  it('sends a card it already shows as the fields it changed, and a new card whole', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0, { status: 'closed', closedAt: 3 })] }, at(1))
    const other = brandString<CardId>('other')
    const written = records.write([
      { type: 'card', value: card(5, { status: 'open' }) },
      { type: 'card', value: { ...card(1), id: other } },
    ])
    expect(records.getSnapshot().cards.get(cardId)).toEqual(card(5))
    await Promise.resolve()
    expect(sends[0]?.changes).toEqual([
      { type: 'card-patch', id: cardId, fields: { x: 5, status: 'open', closedAt: null } },
      { type: 'card', value: { ...card(1), id: other } },
    ])
    sends[0]?.answer.resolve(at(2))
    await written
  })

  it('reverts a refused write alone, keeping the one sent after it', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const first = records.write([{ type: 'card', value: card(1) }])
    const second = records.write([{ type: 'card', value: card(2) }])
    expect(sends).toHaveLength(2)
    sends[0]?.answer.reject(new Error('closed elsewhere'))
    await expect(first).rejects.toThrow('closed elsewhere')
    expect(xOf(records)).toBe(2)
    sends[1]?.answer.reject(new Error('closed elsewhere'))
    await expect(second).rejects.toThrow('closed elsewhere')
    expect(xOf(records)).toBe(0)
  })

  it('shows a closed tab, a closed card and a new state the way the Host settles them, and sends what the user meant', async () => {
    const { records, sends } = controlled()
    const first = newComponentRecord({ id: brandString<ComponentId>('k1'), cardId, order: 0, kind: 'k', state: { a: 1 } })
    const second = newComponentRecord({ id: brandString<ComponentId>('k2'), cardId, order: 1, kind: 'k', state: { a: 2 } })
    records.replace({ ...EMPTY, cards: [card(0, { selected: first.id })], components: [first, second] }, at(1))
    const written = records.write([
      { type: 'component-state', id: second.id, state: { a: 3 } },
      { type: 'close-tab', id: first.id, keepsCard: false },
    ])
    expect(records.getSnapshot().components).toEqual(new Map([[second.id, { ...second, state: { a: 3 } }]]))
    expect(records.getSnapshot().cards.get(cardId)).toEqual(card(0, { selected: second.id }))
    const closing = records.write([{ type: 'close-card', id: cardId }])
    expect(records.getSnapshot().cards.get(cardId)).toEqual(card(0, { selected: second.id, status: 'closed', closedAt: CLOSED_AT }))
    await Promise.resolve()
    expect(sends[0]?.changes).toEqual([
      { type: 'component-state', id: second.id, state: { a: 3 } },
      { type: 'close-tab', id: first.id, keepsCard: false },
    ])
    sends[0]?.answer.resolve(at(4))
    await written
    await Promise.resolve()
    expect(sends[1]?.changes).toEqual([{ type: 'close-card', id: cardId }])
    sends[1]?.answer.resolve(at(5))
    await closing
  })

  it('does not send a write its own view already refuses, and shows nothing of it', async () => {
    const { records, sends } = controlled()
    const only = newComponentRecord({ id: brandString<ComponentId>('k1'), cardId, order: 0, kind: 'k', state: null })
    records.replace({ ...EMPTY, cards: [card(0, { status: 'closed', closedAt: 3 })], components: [only] }, at(1))
    const listener = vi.fn()
    records.subscribe(listener)
    await expect(records.write([
      { type: 'card', value: { ...card(1), id: brandString<CardId>('fresh') } },
      { type: 'close-tab', id: only.id, keepsCard: false },
    ])).rejects.toThrow('is closed')
    expect(records.getSnapshot().cards.size).toBe(1)
    expect(records.getSnapshot().components.size).toBe(1)
    await Promise.resolve()
    expect(sends).toEqual([])
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('numbering a window\'s writes', () => {
  it('counts them from 1 and tells the Host how far every write has had its answer', () => {
    const numbering = new WriteNumbering('window-1')
    const tickets = [numbering.next(), numbering.next(), numbering.next()]
    expect(tickets).toEqual([1, 2, 3].map(seq => ({ writer: 'window-1', seq, answeredThrough: 0 })))
    numbering.answered(2)
    expect(numbering.next().answeredThrough).toBe(0)
    numbering.answered(1)
    expect(numbering.next().answeredThrough).toBe(2)
    numbering.answered(3)
    expect(numbering.next()).toEqual({ writer: 'window-1', seq: 6, answeredThrough: 3 })
  })
})
