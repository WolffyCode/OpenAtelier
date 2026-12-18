/**
 * Which cards a window sees, looks at and keeps drawn (C11, 画布交互规格 7): in the viewport; more than half in sight
 * for a second, the window in front and not from summary-face far; the ring of half a screen around the view, every
 * camera a flight passes, and the cards the window works with.
 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AreaSize, Camera } from '../src/layout/world.ts'
import type { CameraFlightView } from '../src/client/camera-controller.ts'
import { CardView, SEEN_AFTER_MS, type SeenClock, type ViewedCard } from '../src/client/card-view.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { CardId } from '../src/types.ts'

const AREA: AreaSize = { width: 1000, height: 800 }
const AT_ORIGIN: Camera = { x: 0, y: 0, zoom: 1 }

function card(id: string, x: number, y: number, options: { readonly pinned?: boolean } = {}): ViewedCard {
  const pinned = { x: 10, y: 10, w: 300, h: 200, scale: 1 }
  const record = { id: brandString<CardId>(id), ...options.pinned === true ? { pinned } : {} }
  return { record, rect: { x, y, w: 400, h: 300 } }
}

/** A clock the test moves by hand. */
function manualClock() {
  let now = 0
  const waits: { at: number; run: () => void }[] = []
  const clock: SeenClock = {
    now: () => now,
    after: (ms, run) => {
      const wait = { at: now + ms, run }
      waits.push(wait)
      return () => { waits.splice(waits.indexOf(wait), 1) }
    },
  }
  const advance = (ms: number): void => {
    now += ms
    for (const wait of waits.filter(pending => pending.at <= now)) {
      waits.splice(waits.indexOf(wait), 1)
      wait.run()
    }
  }
  return { clock, advance }
}

function viewWith(cards: readonly ViewedCard[]) {
  const sources = {
    drawn: new ValueSource<readonly ViewedCard[]>(cards),
    camera: new ValueSource<Camera>(AT_ORIGIN),
    area: new ValueSource<AreaSize>(AREA),
    flight: new ValueSource<CameraFlightView | undefined>(undefined),
    maximized: new ValueSource<CardId | undefined>(undefined),
    foreground: new ValueSource(true),
    focused: new ValueSource<CardId | undefined>(undefined),
  }
  const { clock, advance } = manualClock()
  const view = new CardView({ ...sources, clock })
  const held = new ValueSource<ReadonlySet<CardId>>(new Set())
  const mounted = view.mountedAround(held)
  return { ...sources, view, held, mounted, advance }
}

const ids = (set: ReadonlySet<CardId>): string[] => [...set].toSorted()

describe('visible', () => {
  it('holds the cards with any of them in the viewport, pinned ones always, and only the maximized one while there is one', () => {
    const { view, camera, maximized } = viewWith([
      card('in', 100, 100), card('edge', 900, 700), card('out', 1200, 100), card('pinned', 5000, 5000, { pinned: true }),
    ])
    expect(ids(view.visible.getSnapshot())).toEqual(['edge', 'in', 'pinned'])
    // 'edge' (900 to 1300) still shows its left end.
    camera.set({ x: 1000, y: 0, zoom: 1 })
    expect(ids(view.visible.getSnapshot())).toEqual(['edge', 'out', 'pinned'])
    camera.set({ x: 1300, y: 0, zoom: 1 })
    expect(ids(view.visible.getSnapshot())).toEqual(['out', 'pinned'])
    maximized.set(brandString<CardId>('in'))
    expect(ids(view.visible.getSnapshot())).toEqual(['in'])
  })
})

describe('seen', () => {
  it('takes a card more than half in sight for a second without a break, and drops it at once when it leaves', () => {
    const { view, camera, advance } = viewWith([card('a', 100, 100), card('half', 800, 100)])
    const release = view.follow()
    expect(ids(view.seen.getSnapshot())).toEqual([])
    advance(SEEN_AFTER_MS - 1)
    expect(ids(view.seen.getSnapshot())).toEqual([])
    advance(1)
    // 'half' shows 200 of its 400: not more than half.
    expect(ids(view.seen.getSnapshot())).toEqual(['a'])
    camera.set({ x: 400, y: 0, zoom: 1 })
    expect(ids(view.seen.getSnapshot())).toEqual([])
    advance(SEEN_AFTER_MS)
    expect(ids(view.seen.getSnapshot())).toEqual(['half'])
    release()
  })

  it('is empty while the window is behind others, and below readable zoom for all but pinned and maximized cards', () => {
    const { view, camera, foreground, maximized, advance } = viewWith([
      card('a', 100, 100), card('b', 600, 400), card('pinned', 5000, 5000, { pinned: true }),
    ])
    const release = view.follow()
    advance(SEEN_AFTER_MS)
    expect(ids(view.seen.getSnapshot())).toEqual(['a', 'b', 'pinned'])
    foreground.set(false)
    expect(ids(view.seen.getSnapshot())).toEqual([])
    foreground.set(true)
    // View-only (30% to 50%) draws the cards as usual, but their words are too small to read (S7).
    camera.set({ x: 0, y: 0, zoom: 0.49 })
    advance(SEEN_AFTER_MS)
    expect(ids(view.seen.getSnapshot())).toEqual(['pinned'])
    camera.set({ x: 0, y: 0, zoom: 0.5 })
    advance(SEEN_AFTER_MS)
    expect(ids(view.seen.getSnapshot())).toEqual(['a', 'b', 'pinned'])
    maximized.set(brandString<CardId>('b'))
    advance(SEEN_AFTER_MS)
    expect(ids(view.seen.getSnapshot())).toEqual(['b'])
    release()
    expect(ids(view.seen.getSnapshot())).toEqual([])
  })

  it('takes the focused card at once once more than half of it is in sight; the others still wait a second', () => {
    const { view, camera, focused, advance } = viewWith([card('a', 100, 100), card('b', 1200, 100)])
    const release = view.follow()
    focused.set(brandString<CardId>('a'))
    expect(ids(view.seen.getSnapshot())).toEqual(['a'])
    // The focused card out of sight is not looked at; once a pan brings it back it is, while 'b' swept in has to wait.
    camera.set({ x: 1000, y: 0, zoom: 1 })
    focused.set(brandString<CardId>('b'))
    expect(ids(view.seen.getSnapshot())).toEqual(['b'])
    focused.set(brandString<CardId>('a'))
    expect(ids(view.seen.getSnapshot())).toEqual([])
    advance(SEEN_AFTER_MS)
    expect(ids(view.seen.getSnapshot())).toEqual(['b'])
    release()
  })

  it('does not take the focused card while the window is behind others, or below readable zoom', () => {
    const { view, camera, foreground, focused } = viewWith([card('a', 100, 100)])
    const release = view.follow()
    focused.set(brandString<CardId>('a'))
    foreground.set(false)
    expect(ids(view.seen.getSnapshot())).toEqual([])
    foreground.set(true)
    camera.set({ x: 0, y: 0, zoom: 0.49 })
    expect(ids(view.seen.getSnapshot())).toEqual([])
    release()
  })
})

describe('mounted', () => {
  it('keeps the cards within half a screen around the view drawn, and destroys the ones beyond', () => {
    const { mounted, camera } = viewWith([card('in', 100, 100), card('near', 1400, 100), card('far', 1600, 100)])
    // The ring reaches 500 beyond the viewport's right edge at 1000: 'near' starts at 1400, 'far' at 1600.
    expect(ids(mounted.getSnapshot())).toEqual(['in', 'near'])
    // From 1000 the ring starts at 500: 'in' (100 to 500) is out of it now.
    camera.set({ x: 1000, y: 0, zoom: 1 })
    expect(ids(mounted.getSnapshot())).toEqual(['far', 'near'])
  })

  it('keeps the held, pinned and maximized cards wherever they are, and every card before the canvas is laid out', () => {
    const { mounted, held, maximized, area } = viewWith([
      card('in', 100, 100), card('held', 9000, 0), card('max', 0, 9000), card('pinned', 9000, 9000, { pinned: true }), card('gone', -9000, 0),
    ])
    expect(ids(mounted.getSnapshot())).toEqual(['in', 'pinned'])
    held.set(new Set([brandString<CardId>('held')]))
    maximized.set(brandString<CardId>('max'))
    expect(ids(mounted.getSnapshot())).toEqual(['held', 'in', 'max', 'pinned'])
    area.set({ width: 0, height: 0 })
    expect(ids(mounted.getSnapshot())).toEqual(['gone', 'held', 'in', 'max', 'pinned'])
  })

  it('draws the cards along a flight before the camera gets there, and lets them go when it lands elsewhere', () => {
    const { mounted, flight } = viewWith([card('in', 100, 100), card('there', 20000, 0)])
    const path: Camera[] = [AT_ORIGIN, { x: 10000, y: 0, zoom: 0.5 }, { x: 19800, y: 0, zoom: 1 }]
    flight.set({ targetCardId: brandString<CardId>('there'), dimsOthers: true, isFocusShown: false, path })
    expect(ids(mounted.getSnapshot())).toEqual(['in', 'there'])
    flight.set(undefined)
    expect(ids(mounted.getSnapshot())).toEqual(['in'])
  })
})
