// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CameraStore } from '../src/client/camera-store.ts'
import { streamEndError } from '../src/client/connection.ts'
import { ValueSource } from '../src/client/observable.ts'
import {
  DEFAULT_MIN_SIZE, EDGE_PAN_MAX_STEP_PX, EDGE_PAN_ZONE_PX, edgePanStep, MERGE_DELAY_MS, resizedFields, resizedRect, StageController,
} from '../src/client/stage.ts'
import { componentSignals, VIEWED_SHARE, windowForeground } from '../src/client/view-signals.ts'
import type { AreaSize } from '../src/layout/world.ts'
import type { CanvasId, CardId, ComponentId } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { memoryStorage } from './support/canvas-ui.client.tsx'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'

const START = { x: 100, y: 100, w: 300, h: 200 }
const MIN = { w: 120, h: 80 }

describe('resizing', () => {
  it.each([
    ['e', { x: 20, y: 0 }, { x: 100, y: 100, w: 320, h: 200 }],
    ['w', { x: 20, y: 0 }, { x: 120, y: 100, w: 280, h: 200 }],
    ['s', { x: 0, y: 30 }, { x: 100, y: 100, w: 300, h: 230 }],
    ['n', { x: 0, y: 30 }, { x: 100, y: 130, w: 300, h: 170 }],
    ['se', { x: 10, y: 10 }, { x: 100, y: 100, w: 310, h: 210 }],
    ['nw', { x: 10, y: 10 }, { x: 110, y: 110, w: 290, h: 190 }],
    ['ne', { x: 10, y: 10 }, { x: 100, y: 110, w: 310, h: 190 }],
    ['sw', { x: 10, y: 10 }, { x: 110, y: 100, w: 290, h: 210 }],
  ] as const)('drags the %s edge', (edge, delta, expected) => {
    expect(resizedRect(START, edge, delta, MIN)).toEqual(expected)
  })

  it.each([
    ['e', ['w']], ['w', ['x', 'w']], ['s', ['h']], ['n', ['y', 'h']],
    ['se', ['w', 'h']], ['nw', ['x', 'w', 'y', 'h']], ['ne', ['w', 'y', 'h']], ['sw', ['x', 'w', 'h']],
  ] as const)('writes only the sides a drag of the %s edge moves', (edge, fields) => {
    expect(Object.keys(resizedFields(resizedRect(START, edge, { x: 10, y: 10 }, MIN), edge)).toSorted()).toEqual([...fields].toSorted())
  })

  it('stops at the minimum size with the opposite edges fixed', () => {
    expect(resizedRect(START, 'nw', { x: 1000, y: 1000 }, MIN)).toEqual({ x: 280, y: 220, w: 120, h: 80 })
  })
})

describe('scrolling at an edge while a card is moved', () => {
  const AREA = { width: 1000, height: 800 }

  it('is still away from the edges and fastest at them, falling off in a straight line across the zone', () => {
    expect(edgePanStep({ x: 500, y: 400 }, AREA)).toEqual({ x: 0, y: 0 })
    expect(edgePanStep({ x: EDGE_PAN_ZONE_PX, y: AREA.height - EDGE_PAN_ZONE_PX }, AREA)).toEqual({ x: 0, y: 0 })
    expect(edgePanStep({ x: 0, y: 400 }, AREA)).toEqual({ x: EDGE_PAN_MAX_STEP_PX, y: 0 })
    expect(edgePanStep({ x: EDGE_PAN_ZONE_PX / 2, y: 400 }, AREA)).toEqual({ x: EDGE_PAN_MAX_STEP_PX / 2, y: 0 })
    expect(edgePanStep({ x: AREA.width - EDGE_PAN_ZONE_PX / 2, y: 400 }, AREA)).toEqual({ x: -EDGE_PAN_MAX_STEP_PX / 2, y: 0 })
    // Rounded to whole pixels: 18 × 3/4 = 13.5 scrolls 14.
    expect(edgePanStep({ x: 500, y: EDGE_PAN_ZONE_PX / 4 }, AREA)).toEqual({ x: 0, y: 14 })
    expect(edgePanStep({ x: AREA.width - 27, y: 400 }, AREA)).toEqual({ x: -1, y: 0 })
    // Past the edge, as a captured pointer may go, it stays at the fastest.
    expect(edgePanStep({ x: -40, y: AREA.height + 40 }, AREA)).toEqual({ x: EDGE_PAN_MAX_STEP_PX, y: -EDGE_PAN_MAX_STEP_PX })
  })
})

/** Animation frames the test runs one at a time. */
function manualFrames() {
  const queued = new Map<number, FrameRequestCallback>()
  let next = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    next += 1
    queued.set(next, callback)
    return next
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { queued.delete(id) })
  return {
    pending: () => queued.size,
    run: () => {
      const callbacks = [...queued.values()]
      queued.clear()
      for (const callback of callbacks) callback(0)
    },
  }
}

function stageOf(harness: ReturnType<typeof canvasHarness>) {
  const area = new ValueSource<AreaSize>({ width: 1000, height: 800 })
  const opened: unknown[] = []
  const stage = new StageController(harness.model, harness.registry, { camera: harness.camera, area }, brandString<CanvasId>('canvas-1'),
    new ValueSource(true), (target) => { opened.push(target) })
  return { stage, area, opened }
}

describe('stage controller', () => {
  it('pinches through 100%: rests there within 3%, goes on from the hand past it, and starts over after another move', () => {
    const harness = canvasHarness()
    const { stage } = stageOf(harness)
    const anchor = { x: 500, y: 400 }
    const pinch = (deltaY: number) => { stage.wheelZoom({ deltaY, deltaMode: 0 }, anchor) }
    pinch(4)
    expect(harness.camera.getSnapshot().zoom).toBeCloseTo(Math.exp(-0.04), 9)
    pinch(-2)
    expect(harness.camera.getSnapshot().zoom).toBe(1)
    for (let event = 0; event < 4; event += 1) {
      pinch(-1)
      expect(harness.camera.getSnapshot().zoom).toBe(1)
    }
    pinch(-2)
    expect(harness.camera.getSnapshot().zoom).toBeCloseTo(Math.exp(0.04), 9)
    pinch(2)
    expect(harness.camera.getSnapshot().zoom).toBe(1)
    // A pan in between: the next pinch goes on from what shows.
    stage.panBy({ x: 10, y: 0 })
    pinch(-2)
    expect(harness.camera.getSnapshot().zoom).toBe(1)
    pinch(-2)
    expect(harness.camera.getSnapshot().zoom).toBeCloseTo(Math.exp(0.04), 9)
  })

  it('leaves the camera alone when there is nothing to fit, and uses the default minimum for an empty card', async () => {
    const harness = canvasHarness()
    const { minSize: _minSize, ...withoutMinimum } = testNoteType()
    harness.model.registerType(withoutMinimum)
    const { stage } = stageOf(harness)
    stage.fitAll()
    expect(harness.camera.getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
    const empty = await harness.model.createCard({ userInitiated: false })
    const [card] = harness.model.drawn.getSnapshot()
    if (card === undefined || empty.status !== 'empty-card') throw new Error('no card')
    expect(stage.minSizeOf(card)).toEqual(DEFAULT_MIN_SIZE)
    await harness.model.addComponent(empty.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, { userInitiated: false })
    const [withNote] = harness.model.drawn.getSnapshot()
    if (withNote === undefined) throw new Error('no card')
    expect(stage.minSizeOf(withNote)).toEqual(DEFAULT_MIN_SIZE)
  })

  it('focuses an empty card by raising it, opens menus and reports failed card changes', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const { stage, opened } = stageOf(harness)
    const first = await harness.model.createCard({ userInitiated: false })
    await harness.model.createCard({ userInitiated: false })
    if (first.status !== 'empty-card') throw new Error('no card')
    stage.focusCard(first.cardId, true)
    await settle()
    expect(harness.model.focused.getSnapshot()).toBeUndefined()
    expect(harness.records.getSnapshot().cards.get(first.cardId)?.z).toBe(3)
    stage.openCanvasMenu({ x: 10, y: 20 }, { x: 15, y: 25 })
    stage.openZoomMenu({ x: 1, y: 1 })
    expect(opened).toEqual([
      { kind: 'canvas', value: { canvasId: 'canvas-1', at: { x: 10, y: 20 } } },
      { kind: 'canvas-zoom', value: { canvasId: 'canvas-1' } },
    ])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let index = 0; index < 5; index++) harness.failures.push(new Error('refused'))
    stage.placeCard(first.cardId, { x: 1, y: 1, w: 300, h: 300 })
    stage.closeCard(first.cardId)
    stage.newCardAt({ x: 1, y: 1 })
    stage.addTab(first.cardId, TEST_NOTE_KIND)
    stage.clickTab(first.cardId, brandString<ComponentId>('missing'))
    await settle()
    expect(error).toHaveBeenCalledWith('canvas: a card change failed', expect.any(Error))
    error.mockRestore()
    expect(stage.cardIdOf('raw')).toBe('raw')
  })

  it('shows the merge after the pointer rests on a header that takes the card, and merges it there (spec 4-09)', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType({
      availability: ref => ({
        getSnapshot: () => ref.state.note === 'archived' ? { kind: 'archived', restore: () => Promise.resolve() } : { kind: 'ok' },
        subscribe: () => () => {},
      }),
    }))
    const { stage } = stageOf(harness)
    const note = (text: string) => ({ kind: TEST_NOTE_KIND, mode: 'state', state: { note: text } }) as const
    const opened = async (text: string): Promise<CardId> => {
      const result = await harness.model.createCard({ first: note(text), userInitiated: false })
      if (result.status !== 'opened') throw new Error(`no card for ${text}`)
      return result.cardId
    }
    const [a, b, archived, pinned] = [await opened('a'), await opened('b'), await opened('archived'), await opened('pinned')]
    await harness.model.addComponent(a, note('a2'), { userInitiated: false })
    await harness.model.pinCard(pinned, { x: 0, y: 0, w: 300, h: 200, scale: 1 })
    await settle()
    vi.useFakeTimers()
    const at = { x: 10, y: 10 }
    for (const refused of [a, archived, pinned]) {
      stage.hoverHeader(a, refused, at)
      vi.advanceTimersByTime(MERGE_DELAY_MS)
      expect(stage.mergePreview.getSnapshot()).toBeUndefined()
    }
    harness.model.maximize(b)
    stage.hoverHeader(a, b, at)
    vi.advanceTimersByTime(MERGE_DELAY_MS)
    expect(stage.mergePreview.getSnapshot()).toBeUndefined()
    harness.model.restore()
    stage.hoverHeader(a, undefined, at)
    stage.hoverHeader(a, b, at)
    vi.advanceTimersByTime(MERGE_DELAY_MS - 1)
    expect(stage.mergePreview.getSnapshot()).toBeUndefined()
    stage.hoverHeader(a, b, { x: 20, y: 30 })
    vi.advanceTimersByTime(1)
    expect(stage.mergePreview.getSnapshot()).toEqual({ sourceId: a, targetId: b })
    expect(stage.mergePointer.getSnapshot()).toEqual({ x: 20, y: 30 })
    stage.hoverHeader(a, undefined, at)
    expect(stage.mergePreview.getSnapshot()).toBeUndefined()
    stage.hoverHeader(a, b, at)
    stage.endMove()
    vi.advanceTimersByTime(MERGE_DELAY_MS)
    expect(stage.mergePreview.getSnapshot()).toBeUndefined()
    vi.useRealTimers()
    const shownBefore = harness.records.getSnapshot().cards.get(a)?.selected
    expect(shownBefore).toBeDefined()
    stage.mergeCard(a, b)
    await settle()
    const { cards, components } = harness.records.getSnapshot()
    expect(cards.has(a)).toBe(false)
    const strip = [...components.values()].filter(component => component.cardId === b).toSorted((left, right) => left.order - right.order)
    expect(strip.map(component => component.state)).toEqual([{ note: 'b' }, { note: 'a' }, { note: 'a2' }])
    expect(cards.get(b)?.selected).toBe(shownBefore)
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: b, componentId: shownBefore })
    // Nothing is left to merge: the card is gone.
    stage.mergeCard(a, b)
    await settle()
    expect(harness.records.getSnapshot().cards.get(b)?.selected).toBe(shownBefore)
  })

  it('puts everything back when the Host refuses a merge, and the focus on the dragged card', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const { stage } = stageOf(harness)
    const opened = async (text: string): Promise<CardId> => {
      const result = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: text } }, userInitiated: false })
      if (result.status !== 'opened') throw new Error(`no card for ${text}`)
      return result.cardId
    }
    const [a, b] = [await opened('a'), await opened('b')]
    await settle()
    const before = harness.records.getSnapshot()
    const shown = before.cards.get(a)?.selected
    expect(shown).toBeDefined()
    harness.failures.push(new Error('refused'))
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
    stage.mergeCard(a, b)
    await settle()
    const after = harness.records.getSnapshot()
    // The focus coming back raises the dragged card; nothing else of it changed.
    const draggedBefore = before.cards.get(a)
    expect({ ...after.cards.get(a), z: draggedBefore?.z }).toEqual(draggedBefore)
    expect(after.components).toEqual(before.components)
    expect(after.cards.get(b)?.selected).toBe(before.cards.get(b)?.selected)
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: a, componentId: shown })
    expect(failure).toHaveBeenCalledWith('canvas: a card change failed', expect.any(Error))
    failure.mockRestore()
  })

  it('takes a tab out into a new card of the same size, and puts it back with the focus when the Host refuses', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const { stage } = stageOf(harness)
    const opened = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    if (opened.status !== 'opened') throw new Error('no card')
    const second = await harness.model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false })
    if (second.status !== 'opened') throw new Error('no second tab')
    await settle()
    const source = harness.records.getSnapshot().cards.get(opened.cardId)
    if (source === undefined) throw new Error('no source card')
    harness.failures.push(new Error('refused'))
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
    stage.detachTab(second.componentId, { x: 900, y: 600, w: source.w, h: source.h })
    await settle()
    expect(harness.records.getSnapshot().cards.size).toBe(1)
    expect(harness.records.getSnapshot().components.get(second.componentId)?.cardId).toBe(opened.cardId)
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: opened.cardId, componentId: second.componentId })
    failure.mockRestore()
    stage.detachTab(second.componentId, { x: 900, y: 600, w: source.w, h: source.h })
    await settle()
    const moved = harness.records.getSnapshot().components.get(second.componentId)
    const created = moved === undefined ? undefined : harness.records.getSnapshot().cards.get(moved.cardId)
    expect(created).toMatchObject({ x: 900, y: 600, w: source.w, h: source.h, status: 'open' })
    expect(created?.id).not.toBe(opened.cardId)
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: created?.id, componentId: second.componentId })
    // A card's only tab stays: pulling it moves the card.
    stage.detachTab(second.componentId, { x: 0, y: 0, w: source.w, h: source.h })
    await settle()
    expect(harness.records.getSnapshot().components.get(second.componentId)?.cardId).toBe(created?.id)
  })

  it('moves a tab within its strip, and leaves it where it is when it goes before itself', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const { stage } = stageOf(harness)
    const opened = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    if (opened.status !== 'opened') throw new Error('no card')
    const second = await harness.model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: false })
    if (second.status !== 'opened') throw new Error('no second tab')
    await settle()
    const strip = () => [...harness.records.getSnapshot().components.values()]
      .toSorted((left, right) => left.order - right.order).map(component => component.id)
    const sent = harness.sent.length
    stage.moveTab(second.componentId, second.componentId)
    await settle()
    expect(harness.sent.length).toBe(sent)
    stage.moveTab(second.componentId, opened.componentId)
    await settle()
    expect(strip()).toEqual([second.componentId, opened.componentId])
  })

  it('scrolls every frame while the pointer stays at an edge, redraws the card, and stops off the edge or at the end', () => {
    const frames = manualFrames()
    const harness = canvasHarness()
    const { stage } = stageOf(harness)
    let redraws = 0
    const redraw = (): void => { redraws += 1 }
    stage.edgePan({ x: 500, y: 400 }, redraw)
    expect(frames.pending()).toBe(0)
    stage.edgePan({ x: 0, y: 400 }, redraw)
    stage.edgePan({ x: 0, y: 400 }, redraw)
    expect(frames.pending()).toBe(1)
    frames.run()
    frames.run()
    expect(harness.camera.getSnapshot().x).toBe(-2 * EDGE_PAN_MAX_STEP_PX)
    expect(redraws).toBe(2)
    stage.edgePan({ x: 500, y: 400 }, redraw)
    expect(frames.pending()).toBe(0)
    stage.edgePan({ x: 1000, y: 800 }, redraw)
    stage.endMove()
    expect(frames.pending()).toBe(0)
    expect(harness.camera.getSnapshot()).toEqual({ x: -2 * EDGE_PAN_MAX_STEP_PX, y: 0, zoom: 1 })
    vi.unstubAllGlobals()
  })
})

describe('component signals', () => {
  it('is visible while some of the card shows and viewed from 30% at readable zoom, both only in front', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const opened = await harness.model.createCard({ at: { x: 0, y: 0 }, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    const foreground = new ValueSource(true)
    const signals = componentSignals(opened.componentId, harness.model, { camera: harness.camera, area: harness.area }, foreground)
    const all = [signals.selected, signals.visible, signals.viewed, signals.focused]
    expect(all.map(signal => signal.getSnapshot())).toEqual([true, true, true, false])
    harness.camera.set({ x: 300 * (1 - VIEWED_SHARE) + 1, y: 0, zoom: 1 })
    expect([signals.visible.getSnapshot(), signals.viewed.getSnapshot()]).toEqual([true, false])
    harness.camera.set({ x: 0, y: 0, zoom: 0.4 })
    expect(signals.viewed.getSnapshot()).toBe(false)
    harness.camera.set({ x: 5000, y: 0, zoom: 1 })
    expect(signals.visible.getSnapshot()).toBe(false)
    harness.camera.set({ x: 0, y: 0, zoom: 1 })
    foreground.set(false)
    expect([signals.visible.getSnapshot(), signals.viewed.getSnapshot()]).toEqual([false, false])
    await harness.model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: true })
    foreground.set(true)
    expect([signals.selected.getSnapshot(), signals.visible.getSnapshot()]).toEqual([false, false])
    // A tab its card does not show cannot hold the focus; once shown it can.
    harness.model.focus({ cardId: opened.cardId, componentId: opened.componentId }, false)
    expect(signals.focused.getSnapshot()).toBe(false)
    await harness.model.selectTab(opened.cardId, opened.componentId)
    harness.model.focus({ cardId: opened.cardId, componentId: opened.componentId }, false)
    expect(signals.focused.getSnapshot()).toBe(true)
  })

  it('follows the window coming to the front and going away', () => {
    const { source, dispose } = windowForeground(window)
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    window.dispatchEvent(new Event('blur'))
    expect(source.getSnapshot()).toBe(false)
    hasFocus.mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    expect(source.getSnapshot()).toBe(true)
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(source.getSnapshot()).toBe(false)
    dispose()
    hidden.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(source.getSnapshot()).toBe(false)
    hasFocus.mockRestore()
    hidden.mockRestore()
  })
})

describe('camera storage', () => {
  const canvasId = brandString<CanvasId>('c')
  const key = 'openatelier.canvas.camera.c'

  it('starts at home for a missing, unreadable or malformed camera and clamps a stored zoom', () => {
    const storage = memoryStorage()
    expect(new CameraStore(canvasId, storage).getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    storage.setItem(key, '{broken')
    expect(new CameraStore(canvasId, storage).getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
    storage.setItem(key, JSON.stringify({ x: 'a' }))
    expect(new CameraStore(canvasId, storage).getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
    storage.setItem(key, JSON.stringify({ x: 1, y: 2, zoom: 9 }))
    expect(new CameraStore(canvasId, storage).getSnapshot()).toEqual({ x: 1, y: 2, zoom: 2 })
  })

  it('writes after the camera rests, flushes on dispose, and survives a full storage', () => {
    vi.useFakeTimers()
    const storage = memoryStorage()
    const store = new CameraStore(canvasId, storage)
    store.set({ x: 1, y: 1, zoom: 1 })
    store.set({ x: 2, y: 2, zoom: 1 })
    vi.advanceTimersByTime(100)
    expect(storage.getItem(key)).toBeNull()
    vi.advanceTimersByTime(200)
    expect(storage.getItem(key)).toBe(JSON.stringify({ x: 2, y: 2, zoom: 1 }))
    store.set({ x: 3, y: 3, zoom: 1 })
    store.dispose()
    expect(storage.getItem(key)).toBe(JSON.stringify({ x: 3, y: 3, zoom: 1 }))
    store.dispose()
    const full = memoryStorage()
    full.setItem = () => { throw new Error('full') }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing = new CameraStore(canvasId, full)
    failing.set({ x: 9, y: 9, zoom: 1 })
    vi.advanceTimersByTime(300)
    expect(warn).toHaveBeenCalledWith('canvas: the camera could not be saved', expect.any(Error))
    warn.mockRestore()
    vi.useRealTimers()
  })
})

describe('the follow stream ending', () => {
  it('reconnects after its baseline and fails before it', () => {
    expect(streamEndError(true).name).toBe('RemoteStreamCarrierError')
    expect(streamEndError(false).message).toBe('Canvas state stream ended before its opening snapshot')
  })
})
