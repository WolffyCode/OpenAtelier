import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CanvasRecords } from '../src/client/records.ts'
import { newComponentRecord } from '../src/records.ts'
import type { CanvasChange, CanvasId, CanvasRecord, CanvasRevision, CardId, CardRecord, ComponentId } from '../src/types.ts'

const canvasId = brandString<CanvasId>('canvas')
const cardId = brandString<CardId>('card')
const EMPTY = { canvases: [], cards: [], components: [] }

function card(x: number, fields: Partial<CardRecord> = {}): CardRecord {
  return { id: cardId, canvasId, x, y: 0, w: 10, h: 10, z: 0, status: 'open', ...fields }
}

const at = (seq: number, epoch = 'run-1'): CanvasRevision => ({ epoch, seq })

/** Records whose sends wait until the test acknowledges or refuses them. */
function controlled() {
  const sends: { changes: readonly CanvasChange[]; answer: PromiseWithResolvers<CanvasRevision> }[] = []
  const records = new CanvasRecords((changes) => {
    const answer = Promise.withResolvers<CanvasRevision>()
    sends.push({ changes, answer })
    return answer.promise
  })
  return { records, sends }
}

const xOf = (records: CanvasRecords): number | undefined => records.getSnapshot().cards.get(cardId)?.x

describe('browser canvas records', () => {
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

  it('sends one write at a time in order, reverts a refused one, and still sends the next', async () => {
    const { records, sends } = controlled()
    records.replace({ ...EMPTY, cards: [card(0)] }, at(1))
    const first = records.write([{ type: 'card', value: card(1) }])
    const second = records.write([{ type: 'card', value: card(2) }])
    await Promise.resolve()
    expect(sends).toHaveLength(1)
    sends[0]?.answer.reject(new Error('closed elsewhere'))
    await expect(first).rejects.toThrow('closed elsewhere')
    expect(xOf(records)).toBe(2)
    await Promise.resolve()
    expect(sends).toHaveLength(2)
    sends[1]?.answer.reject(new Error('closed elsewhere'))
    await expect(second).rejects.toThrow('closed elsewhere')
    expect(xOf(records)).toBe(0)
  })

  it('writes and deletes every table', async () => {
    const { records, sends } = controlled()
    records.replace(EMPTY, at(1))
    const canvas: CanvasRecord = { id: canvasId, name: 'C', color: '#000', order: 0, status: 'open' }
    const component = newComponentRecord({ id: brandString<ComponentId>('k'), cardId, order: 0, kind: 'k', state: { a: 1 } })
    const written = records.write([
      { type: 'canvas', value: canvas },
      { type: 'card', value: card(1) },
      { type: 'component', value: component },
      { type: 'delete', table: 'cards', id: cardId },
    ])
    const shown = records.getSnapshot()
    expect(shown).toEqual({ canvases: new Map([[canvasId, canvas]]), cards: new Map(), components: new Map([[component.id, component]]) })
    await Promise.resolve()
    sends[0]?.answer.resolve(at(5))
    await written
    records.confirm({ type: 'delete', table: 'components', id: component.id }, at(4))
    expect(records.getSnapshot().components.size).toBe(1)
    records.confirm({ type: 'delete', table: 'components', id: component.id }, at(5))
    expect(records.getSnapshot().components.size).toBe(0)
    records.confirm({ type: 'canvas', value: canvas }, at(6))
    records.confirm({ type: 'delete', table: 'canvases', id: canvasId }, at(7))
    expect(records.getSnapshot().canvases.size).toBe(0)
  })
})
