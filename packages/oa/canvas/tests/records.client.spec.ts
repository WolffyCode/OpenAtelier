import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CanvasRecords } from '../src/client/records.ts'
import { newComponentRecord } from '../src/records.ts'
import type { CanvasChange, CanvasId, CanvasRecord, CardId, CardRecord, ComponentId } from '../src/types.ts'

const canvasId = brandString<CanvasId>('canvas')
const cardId = brandString<CardId>('card')

function card(x: number): CardRecord {
  return { id: cardId, canvasId, x, y: 0, w: 10, h: 10, z: 0, status: 'open' }
}

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((settle, fail) => { resolve = settle; reject = fail })
  return { promise, resolve, reject }
}

/** Records whose sends wait until the test settles them. */
function controlled() {
  const sends: { changes: readonly CanvasChange[]; settle: ReturnType<typeof deferred> }[] = []
  const records = new CanvasRecords((changes) => {
    const settle = deferred()
    sends.push({ changes, settle })
    return settle.promise
  })
  return { records, sends }
}

const xOf = (records: CanvasRecords): number | undefined => records.getSnapshot().cards.get(cardId)?.x

describe('browser canvas records', () => {
  it('shows a write at once and keeps it through its own echo', async () => {
    const { records, sends } = controlled()
    const listener = vi.fn()
    const unsubscribe = records.subscribe(listener)
    records.replace({ canvases: [], cards: [card(0)], components: [] })
    const written = records.write([{ type: 'card', value: card(1) }])
    expect(xOf(records)).toBe(1)
    await Promise.resolve()
    sends[0]?.settle.resolve()
    await written
    records.confirm({ type: 'card', value: { ...card(1), status: 'open' } })
    expect(xOf(records)).toBe(1)
    expect(listener).toHaveBeenCalledTimes(3)
    unsubscribe()
    records.confirm({ type: 'card', value: card(7) })
    expect(listener).toHaveBeenCalledTimes(3)
    expect(xOf(records)).toBe(7)
  })

  it('keeps the newer own write over a foreign change committed before it, and the foreign change committed after', async () => {
    const { records, sends } = controlled()
    records.replace({ canvases: [], cards: [card(0)], components: [] })
    void records.write([{ type: 'card', value: card(1) }])
    records.confirm({ type: 'card', value: card(5) })
    expect(xOf(records)).toBe(1)
    records.confirm({ type: 'card', value: card(1) })
    expect(xOf(records)).toBe(1)
    records.confirm({ type: 'card', value: card(9) })
    expect(xOf(records)).toBe(9)
    await Promise.resolve()
    sends[0]?.settle.resolve()
  })

  it('sends one write at a time, in the order they were made', async () => {
    const { records, sends } = controlled()
    const first = records.write([{ type: 'card', value: card(1) }])
    const second = records.write([{ type: 'card', value: card(2) }])
    await Promise.resolve()
    expect(sends).toHaveLength(1)
    sends[0]?.settle.resolve()
    await first
    await Promise.resolve()
    expect(sends.map(send => send.changes)).toEqual([[{ type: 'card', value: card(1) }], [{ type: 'card', value: card(2) }]])
    sends[1]?.settle.resolve()
    await second
  })

  it('reverts a rejected write, still sends the next one, and drops a write passed by a later echo', async () => {
    const { records, sends } = controlled()
    records.replace({ canvases: [], cards: [card(0)], components: [] })
    const failing = records.write([{ type: 'card', value: card(1) }])
    const later = records.write([{ type: 'card', value: card(2) }])
    records.confirm({ type: 'card', value: card(2) })
    expect(xOf(records)).toBe(2)
    await Promise.resolve()
    sends[0]?.settle.reject(new Error('refused'))
    await expect(failing).rejects.toThrow('refused')
    expect(xOf(records)).toBe(2)
    await Promise.resolve()
    sends[1]?.settle.resolve()
    await later
    records.confirm({ type: 'card', value: card(9) })
    expect(xOf(records)).toBe(9)
  })

  it('keeps the other pending writes of a key when one write fails', async () => {
    const { records, sends } = controlled()
    records.replace({ canvases: [], cards: [card(0)], components: [] })
    const failing = records.write([{ type: 'card', value: card(1) }])
    void records.write([{ type: 'card', value: card(2) }])
    await Promise.resolve()
    sends[0]?.settle.reject(new Error('refused'))
    await expect(failing).rejects.toThrow('refused')
    expect(xOf(records)).toBe(2)
    await Promise.resolve()
    sends[1]?.settle.resolve()
  })

  it('reverts to the confirmed record when the only write fails', async () => {
    const { records, sends } = controlled()
    records.replace({ canvases: [], cards: [card(0)], components: [] })
    const failing = records.write([{ type: 'delete', table: 'cards', id: cardId }])
    expect(xOf(records)).toBeUndefined()
    await Promise.resolve()
    sends[0]?.settle.reject(new Error('refused'))
    await expect(failing).rejects.toThrow('refused')
    expect(xOf(records)).toBe(0)
  })

  it('lets a new baseline replace settled writes whose echo was lost, and keeps unsettled ones', async () => {
    const { records, sends } = controlled()
    const settled = records.write([{ type: 'card', value: card(1) }])
    await Promise.resolve()
    sends[0]?.settle.resolve()
    await settled
    records.replace({ canvases: [], cards: [card(3)], components: [] })
    expect(xOf(records)).toBe(3)
    void records.write([{ type: 'card', value: card(4) }])
    records.replace({ canvases: [], cards: [card(5)], components: [] })
    expect(xOf(records)).toBe(4)
    await Promise.resolve()
    sends[1]?.settle.resolve()
  })

  it('writes and deletes every table and matches echoes whatever the key order', async () => {
    const { records, sends } = controlled()
    const canvas: CanvasRecord = { id: canvasId, name: 'c', color: 'blue', order: 0, status: 'open' }
    const component = newComponentRecord({ id: brandString<ComponentId>('k'), cardId, order: 0, kind: 'k', state: { b: 1, a: [2] } })
    const before = records.getSnapshot()
    void records.write([{ type: 'canvas', value: canvas }, { type: 'component', value: component }])
    expect(records.getSnapshot()).not.toBe(before)
    expect(records.getSnapshot().canvases.get(canvasId)).toBe(canvas)
    const { id, cardId: owner, order, kind, release } = component
    const reordered = { release, kind, order, cardId: owner, id, state: { a: [2], b: 1 } }
    records.confirm({ type: 'component', value: reordered })
    records.confirm({ type: 'component', value: { ...component, order: 1 } })
    expect(records.getSnapshot().components.get('k')?.order).toBe(1)
    void records.write([{ type: 'delete', table: 'canvases', id: canvasId }, { type: 'delete', table: 'components', id: 'k' }])
    expect(records.getSnapshot().canvases.size).toBe(0)
    expect(records.getSnapshot().components.size).toBe(0)
    records.confirm({ type: 'delete', table: 'canvases', id: canvasId })
    expect(records.getSnapshot().canvases.size).toBe(0)
    await Promise.resolve()
    for (const send of sends) send.settle.resolve()
  })
})
