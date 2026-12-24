/**
 * The minimap's model (C4, S11 1.7): up while the canvas or a card moves, a second more after the last move, then 300 ms
 * fading; not while a card is maximized; every open card of the canvas but the pinned ones, in its shown kind's color.
 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { FocusTarget } from '../src/contract.ts'
import { FREE_EXTENT, type CanvasExtent } from '../src/extent.ts'
import { MINIMAP_FADE_MS, MINIMAP_LINGER_MS, MinimapModel, type MappedCard, type MappedKinds } from '../src/client/minimap.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { WorldRect } from '../src/layout/world.ts'
import type { CardId, ComponentId } from '../src/types.ts'

function card(id: string, kind: string, options: { readonly pinned?: boolean } = {}): MappedCard {
  const tabId = brandString<ComponentId>(`${id}-tab`)
  const place = { id: brandString<CardId>(id) }
  const record = options.pinned === true ? { ...place, pinned: { x: 0, y: 0, w: 300, h: 200, scale: 1 } } : place
  const rect = { x: 10, y: 20, w: 400, h: 300 }
  return { record, rect, tabs: [{ kind: 'component', record: { id: tabId, kind } }], selected: tabId }
}

function modelWith(cards: readonly MappedCard[], preferences = new Map<string, string>()) {
  const registry: MappedKinds = {
    revision: new ValueSource(0),
    effective: (kind: string) => (kind === 'chat' ? { color: 'sky' } : undefined),
  }
  let now = 0
  const waits: { at: number; run: () => void }[] = []
  const after = (ms: number, run: () => void): (() => void) => {
    const wait = { at: now + ms, run }
    waits.push(wait)
    return () => { waits.splice(waits.indexOf(wait), 1) }
  }
  const advance = (ms: number): void => {
    now += ms
    for (const wait of waits.filter(pending => pending.at <= now)) {
      waits.splice(waits.indexOf(wait), 1)
      wait.run()
    }
  }
  const sources = {
    storage: {
      getItem: (key: string) => preferences.get(key) ?? null,
      setItem: (key: string, value: string) => { preferences.set(key, value) },
    },
    drawn: new ValueSource<readonly MappedCard[]>(cards),
    focused: new ValueSource<FocusTarget | undefined>(undefined),
    maximized: new ValueSource<CardId | undefined>(undefined),
    extent: new ValueSource<CanvasExtent>(FREE_EXTENT),
    pointed: new ValueSource<readonly WorldRect[]>([]),
    registry,
  }
  return { ...sources, minimap: new MinimapModel({ ...sources, after }), advance }
}

describe('minimap', () => {
  it('comes up with a move, stays a second after the last one ends, then fades out', () => {
    const { minimap, advance } = modelWith([card('a', 'chat')])
    expect(minimap.phase.getSnapshot()).toBe('hidden')
    minimap.reportArranging(true)
    expect(minimap.phase.getSnapshot()).toBe('shown')
    minimap.reportArranging(false)
    advance(MINIMAP_LINGER_MS - 1)
    expect(minimap.phase.getSnapshot()).toBe('shown')
    advance(1)
    expect(minimap.phase.getSnapshot()).toBe('fading')
    // A move while it fades brings it back, and it stays while any move goes on.
    minimap.reportArranging(true)
    minimap.reportArranging(true)
    expect(minimap.phase.getSnapshot()).toBe('shown')
    minimap.reportArranging(false)
    advance(MINIMAP_LINGER_MS + MINIMAP_FADE_MS)
    expect(minimap.phase.getSnapshot()).toBe('shown')
    minimap.reportArranging(false)
    advance(MINIMAP_LINGER_MS)
    expect(minimap.phase.getSnapshot()).toBe('fading')
    advance(MINIMAP_FADE_MS)
    expect(minimap.phase.getSnapshot()).toBe('hidden')
  })

  it('is not up while a card is maximized', () => {
    const { minimap, maximized } = modelWith([card('a', 'chat')])
    minimap.reportArranging(true)
    maximized.set(brandString<CardId>('a'))
    expect(minimap.phase.getSnapshot()).toBe('hidden')
    maximized.set(undefined)
    expect(minimap.phase.getSnapshot()).toBe('shown')
  })

  it('is not up on a one-screen canvas, which shows all of itself, and is again once the canvas can grow (审查 2.1)', () => {
    const { minimap, extent } = modelWith([card('a', 'chat')])
    extent.set({ mode: 'fixed', bounds: { left: 0, top: 0, right: 1000, bottom: 800 } })
    minimap.reportArranging(true)
    expect(minimap.phase.getSnapshot()).toBe('hidden')
    extent.set({ mode: 'right', bounds: { left: 0, top: 0, bottom: 800 } })
    expect(minimap.phase.getSnapshot()).toBe('shown')
  })

  it('seeds new windows from the last choice and never overrides another open window', () => {
    const preferences = new Map<string, string>()
    const first = modelWith([], preferences)
    const second = modelWith([], preferences)
    first.minimap.togglePinned()
    expect(second.minimap.isPinned.getSnapshot()).toBe(false)
    expect(modelWith([], preferences).minimap.isPinned.getSnapshot()).toBe(true)
    expect(first.minimap.phase.getSnapshot()).toBe('shown')
    first.maximized.set(brandString<CardId>('a'))
    expect(first.minimap.phase.getSnapshot()).toBe('hidden')
    first.extent.set({ mode: 'fixed', bounds: { left: 0, top: 0, right: 1000, bottom: 800 } })
    first.maximized.set(undefined)
    expect(first.minimap.phase.getSnapshot()).toBe('hidden')
    first.extent.set(FREE_EXTENT)
    expect(first.minimap.phase.getSnapshot()).toBe('shown')
    first.minimap.reportArranging(true)
    first.minimap.togglePinned()
    expect(first.minimap.phase.getSnapshot()).toBe('shown')
    first.minimap.reportArranging(false)
    first.advance(MINIMAP_LINGER_MS)
    first.advance(MINIMAP_FADE_MS)
    expect(first.minimap.phase.getSnapshot()).toBe('hidden')
    expect(modelWith([], preferences).minimap.isPinned.getSnapshot()).toBe(false)
  })

  it('maps every card but the pinned ones, in its shown kind\'s color, and marks the focused one', () => {
    const { minimap, focused } = modelWith([card('a', 'chat'), card('gone', 'nowhere'), card('pin', 'chat', { pinned: true })])
    focused.set({ cardId: brandString<CardId>('a'), componentId: brandString<ComponentId>('a-tab') })
    expect(minimap.cards.getSnapshot()).toEqual([
      { id: 'a', rect: { x: 10, y: 20, w: 400, h: 300 }, color: 'sky', isFocused: true },
      { id: 'gone', rect: { x: 10, y: 20, w: 400, h: 300 }, color: undefined, isFocused: false },
    ])
  })
})
