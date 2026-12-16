import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { RECOVERED_CARD_SIZE, repairChanges } from '../src/host/repair.ts'
import { newComponentRecord } from '../src/records.ts'
import type { CanvasId, CanvasRecord, CardId, CardRecord, ComponentId, ComponentRecord } from '../src/types.ts'

const canvasId = brandString<CanvasId>('canvas')
const canvas: CanvasRecord = { id: canvasId, name: 'Canvas 1', color: 'blue', order: 0, status: 'open' }

function card(id: string, fields: Partial<CardRecord> = {}): CardRecord {
  return { id: brandString<CardId>(id), canvasId, x: 0, y: 0, w: 100, h: 100, z: 1, status: 'open', ...fields }
}

function component(id: string, cardId: string, order: number): ComponentRecord {
  return newComponentRecord({ id: brandString<ComponentId>(id), cardId: brandString<CardId>(cardId), order, kind: 'k', state: null })
}

const mint = (): CardId => brandString<CardId>('recovered')

describe('read-time repair', () => {
  it('leaves sound records alone', () => {
    const empty = card('empty')
    const full = card('full', { selected: brandString<ComponentId>('a') })
    const components = [component('a', 'full', 0), component('b', 'full', 1)]
    expect(repairChanges({ canvases: [canvas], cards: [empty, full], components }, mint)).toEqual([])
  })

  it('deletes an empty pending card and opens one with components, selecting its first tab', () => {
    const changes = repairChanges({
      canvases: [canvas],
      cards: [card('lonely', { status: 'pending' }), card('half', { status: 'pending' })],
      components: [component('b', 'half', 2), component('a', 'half', 1)],
    }, mint)
    expect(changes).toEqual([
      { type: 'delete', table: 'cards', id: 'lonely' },
      { type: 'card', value: card('half', { status: 'open', selected: brandString<ComponentId>('a') }) },
    ])
  })

  it('points a stale selection at the lowest order and keeps a closed card closed', () => {
    const stale = card('stale', { status: 'closed', closedAt: 5, selected: brandString<ComponentId>('gone') })
    expect(repairChanges({ canvases: [canvas], cards: [stale], components: [component('x', 'stale', 3)] }, mint)).toEqual([
      { type: 'card', value: { ...stale, selected: 'x' } },
    ])
  })

  it('gathers components of a missing card into a new card right of the others, written in order', () => {
    const existing = card('existing', { x: 0, y: 0, w: 100, h: 100, z: 4, selected: brandString<ComponentId>('e') })
    const changes = repairChanges({
      canvases: [{ ...canvas, id: brandString<CanvasId>('later'), order: 5 }, canvas, { ...canvas, id: brandString<CanvasId>('gone'), order: -1, status: 'deleted' }],
      cards: [existing],
      components: [component('e', 'existing', 0), component('o2', 'missing', 1), component('o1', 'missing', 0)],
    }, mint)
    const recovered = { id: 'recovered', canvasId, x: 112, y: 0, ...RECOVERED_CARD_SIZE, z: 5 }
    expect(changes).toEqual([
      { type: 'card', value: { ...recovered, status: 'pending' } },
      { type: 'component', value: component('o2', 'recovered', 1) },
      { type: 'component', value: component('o1', 'recovered', 0) },
      { type: 'card', value: { ...recovered, status: 'open', selected: 'o1' } },
    ])
  })

  it('starts recovered cards at the origin of an empty canvas and waits without an open canvas', () => {
    const orphans = [component('o', 'missing', 0)]
    const changes = repairChanges({ canvases: [canvas], cards: [], components: orphans }, mint)
    expect(changes[0]).toEqual({ type: 'card', value: { id: 'recovered', canvasId, x: 0, y: 0, ...RECOVERED_CARD_SIZE, z: 1, status: 'pending' } })
    expect(repairChanges({ canvases: [], cards: [], components: orphans }, mint)).toEqual([])
  })

  it('mints a fresh id by default', () => {
    const [first] = repairChanges({ canvases: [canvas], cards: [], components: [component('o', 'missing', 0)] })
    expect(first?.type === 'card' && first.value.id).toMatch(/^[0-9a-f-]{36}$/u)
  })
})

describe('read-time repair of links', () => {
  const target = brandString<CardId>('target')

  it('drops link groups naming a card that is gone, on another canvas or about to go, and keeps the live ones', () => {
    const elsewhere = card('elsewhere', { canvasId: brandString<CanvasId>('other') })
    const links = { all: target, files: elsewhere.id, gone: brandString<CardId>('gone') }
    const source = card('source', { selected: brandString<ComponentId>('a'), links })
    const changes = repairChanges({
      canvases: [canvas], cards: [source, card('target', { selected: brandString<ComponentId>('b') }), elsewhere],
      components: [component('a', 'source', 0), component('b', 'target', 0)],
    }, mint)
    expect(changes).toEqual([{ type: 'card', value: { ...source, links: { all: target } } }])
    const empty = card('empty-pending', { status: 'pending' })
    const onlyGone = card('only', { selected: brandString<ComponentId>('a'), links: { all: empty.id } })
    const dropped = repairChanges({ canvases: [canvas], cards: [onlyGone, empty], components: [component('a', 'only', 0)] }, mint)
    expect(dropped).toContainEqual({ type: 'card', value: card('only', { selected: brandString<ComponentId>('a') }) })
  })

  it('drops where a tab was opened from when that tab is gone, also for a tab gathered from a lost card', () => {
    const opener = component('opener', 'host', 0)
    const kept = { ...component('kept', 'host', 1), openedFrom: opener.id }
    const stale = { ...component('stale', 'host', 2), openedFrom: brandString<ComponentId>('closed-long-ago') }
    const orphan = { ...component('orphan', 'lost', 0), openedFrom: brandString<ComponentId>('closed-long-ago') }
    const host = card('host', { selected: opener.id })
    const changes = repairChanges({ canvases: [canvas], cards: [host], components: [opener, kept, stale, orphan] }, mint)
    expect(changes).toContainEqual({ type: 'component', value: component('stale', 'host', 2) })
    expect(changes).toContainEqual({ type: 'component', value: { ...component('orphan', 'lost', 0), cardId: mint() } })
    expect(changes.some(change => change.type === 'component' && change.value.id === kept.id)).toBe(false)
  })
})
