// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { streamEndError } from '../src/client/connection.ts'
import { ValueSource } from '../src/client/observable.ts'
import { DEFAULT_MIN_SIZE } from '../src/client/canvas-model.ts'
import {
  EDGE_PAN_MAX_STEP_PX, EDGE_PAN_ZONE_PX, edgePanStep, MERGE_DELAY_MS, resizedFields, resizedRect, StageController,
} from '../src/client/stage.ts'
import { bodyOccurrence } from '../src/client/occurrences.ts'
import { SEEN_AFTER_MS, SEEN_SHARE } from '../src/client/card-view.ts'
import { componentSignals, windowForeground } from '../src/client/view-signals.ts'
import { DRAG_MS } from '../src/client/ui/drag-motion.ts'
import type { CardId, ComponentId } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'
import { recordingShell } from './support/stage-services.client.ts'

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
  const opened: unknown[] = []
  const stage = new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), {
    open: (target) => { opened.push(target) },
    close: () => {},
    opener: new ValueSource<string | null>(null),
  }, recordingShell().services)
  return { stage, area: harness.area, opened }
}

describe('stage controller', () => {
  it('keeps the newer landing on an old refusal and stops the remaining motion on disposal', async () => {
    const harness = canvasHarness()
    const { stage } = stageOf(harness)
    const source = brandString<CardId>('source')
    const targetId = brandString<CardId>('target')
    const shown = brandString<ComponentId>('moved')
    const plan = { moved: [shown], merged: [], shown }
    const earlier = Promise.withResolvers<undefined>()
    vi.spyOn(harness.model, 'mergeCard').mockReturnValueOnce(earlier.promise)
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    const frames = manualFrames()
    try {
      stage.land({ targetId, plan, landsAt: undefined })
      stage.mergeCard(source, targetId)
      stage.land({ targetId, plan, landsAt: undefined, onMore: true })
      earlier.reject(new Error('first refused'))
      await settle()
      expect(failure).toHaveBeenCalledWith('canvas: a card change failed', expect.any(Error))
      expect(stage.landingCard.getSnapshot()?.onMore).toBe(true)
      stage.startMove(source, START)
      stage.endMoveGhost('after-back')
      stage.edgePan({ x: 0, y: 400 }, () => {})
      expect(vi.getTimerCount()).toBe(2)
      expect(frames.pending()).toBe(1)
      stage.dispose()
      expect.soft(vi.getTimerCount()).toBe(0)
      expect(frames.pending()).toBe(0)
    } finally {
      failure.mockRestore()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('pinches through 100%: rests there within 3%, goes on from the hand past it, and starts over after another move', () => {
    const harness = canvasHarness()
    const { stage } = stageOf(harness)
    const anchor = { x: 500, y: 400 }
    const pinch = (deltaY: number) => { stage.camera.wheelZoom({ deltaX: 0, deltaY, deltaMode: 0 }, anchor) }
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
    stage.camera.panBy({ x: 10, y: 0 })
    pinch(-2)
    expect(harness.camera.getSnapshot().zoom).toBe(1)
    pinch(-2)
    expect(harness.camera.getSnapshot().zoom).toBeCloseTo(Math.exp(0.04), 9)
  })

  it('leaves the camera alone when there is nothing to fit, and uses the default minimum for a grid card', async () => {
    const harness = canvasHarness()
    const { minSize: _minSize, ...withoutMinimum } = testNoteType()
    harness.model.registerType(withoutMinimum)
    const { stage } = stageOf(harness)
    stage.camera.fitAll()
    expect(harness.camera.getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
    const empty = await harness.model.createCard({ userInitiated: false })
    const [card] = harness.model.drawn.getSnapshot()
    if (card === undefined || empty.status !== 'opened') throw new Error('no card')
    expect(card.minSize).toEqual(DEFAULT_MIN_SIZE)
    await harness.model.addComponent(empty.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, { userInitiated: false })
    const [withNote] = harness.model.drawn.getSnapshot()
    if (withNote === undefined) throw new Error('no card')
    expect(withNote.minSize).toEqual(DEFAULT_MIN_SIZE)
  })

  it('focuses a card on its shown tab and raises it, opens menus and reports failed card changes', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const { stage, opened } = stageOf(harness)
    const first = await harness.model.createCard({ userInitiated: false })
    await harness.model.createCard({ userInitiated: false })
    if (first.status !== 'opened') throw new Error('no card')
    stage.focusCard(first.cardId, true)
    await settle()
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: first.cardId, componentId: first.componentId })
    expect(harness.records.getSnapshot().cards.get(first.cardId)?.z).toBe(3)
    stage.openCanvasMenu({ x: 10, y: 20 }, { x: 15, y: 25 })
    stage.toggleZoomMenu({ x: 1, y: 1 })
    expect(opened).toEqual([
      { kind: 'canvas', value: { canvasId: 'canvas-1', at: { x: 10, y: 20 } } },
      { kind: 'canvas-zoom', value: { canvasId: 'canvas-1' } },
    ])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let index = 0; index < 5; index++) harness.failures.push(new Error('refused'))
    stage.placeCard(first.cardId, { x: 1, y: 1, w: 300, h: 300 })
    stage.closeCard(first.cardId)
    stage.newCardAt({ x: 1, y: 1 })
    stage.addTab(first.cardId)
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
    expect(stage.mergePreview.getSnapshot()).toMatchObject({
      sourceId: a, targetId: b, plan: { moved: harness.model.cards.getSnapshot()[0]?.componentIds, merged: [] },
    })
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
    // The focus follows the merged tab into the target and never passes through no focus, so the keyboard stays with it.
    if (shownBefore === undefined) throw new Error('the dragged card shows no tab')
    harness.model.focus({ cardId: a, componentId: shownBefore }, false)
    const focusesSeen: unknown[] = []
    const stopWatching = harness.model.focused.subscribe(() => { focusesSeen.push(harness.model.focused.getSnapshot()) })
    stage.mergeCard(a, b)
    await settle()
    stopWatching()
    expect(focusesSeen).not.toContain(undefined)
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

  it('sends only the destination to the chip and flashes the survivor without opening either tab', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType({ mergeSame: present => present }))
    const { stage } = stageOf(harness)
    const request = { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: brandString<OaSessionId>('one') } } } as const
    const first = await harness.model.open(request, { userInitiated: true })
    const second = await harness.model.open(request, { userInitiated: true, inNewCard: true })
    if (first.status !== 'opened' || second.status !== 'opened') throw new Error('Missing cards')
    vi.useFakeTimers()
    try {
      stage.hoverHeader(second.cardId, first.cardId, { x: 10, y: 10 }, second.componentId)
      vi.advanceTimersByTime(MERGE_DELAY_MS)
      const preview = stage.mergePreview.getSnapshot()
      if (!preview) throw new Error('Missing preview')
      const landsAt = { left: 56, top: 92, width: 134, height: 28 }
      stage.land({ targetId: first.cardId, plan: preview.plan, landsAt })
      stage.endMove()
      expect(stage.mergePreview.getSnapshot()).toBeUndefined()
      expect(stage.takeLanding()).toStrictEqual({ targetId: first.cardId, landsAt })
      expect(stage.takeLanding()).toBeUndefined()
      expect(stage.arrivalOf(first.componentId)).toBeUndefined()
      expect(stage.arrivalOf(second.componentId)).toBeUndefined()
      // The tab merged into flashes with the header's tint (卡片实现规格 11.2 并入), then nothing is landing.
      expect(stage.landingCard.getSnapshot()).toEqual({ cardId: first.cardId, keptIds: [first.componentId] })
      vi.advanceTimersByTime(DRAG_MS.tabInDelay + DRAG_MS.tint - 1)
      expect(stage.landingCard.getSnapshot()?.keptIds).toEqual([first.componentId])
      vi.advanceTimersByTime(1)
      expect(stage.landingCard.getSnapshot()).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens only the moving tabs in strip order after the chip lands', () => {
    const { stage } = stageOf(canvasHarness())
    const targetId = brandString<CardId>('target')
    const first = brandString<ComponentId>('first')
    const second = brandString<ComponentId>('second')
    const kept = brandString<ComponentId>('kept')
    const incoming = brandString<ComponentId>('incoming')
    vi.useFakeTimers()
    try {
      const plan = { moved: [first, second], merged: [{ incoming, kept }], shown: kept }
      stage.land({ targetId, plan, landsAt: undefined })
      expect(stage.landingCard.getSnapshot()?.keptIds).toEqual([kept])
      expect(stage.arrivalOf(kept)).toBeUndefined()
      expect(stage.arrivalOf(incoming)).toBeUndefined()
      expect(stage.arrivalOf(first)).toBe(DRAG_MS.tabInDelay)
      expect(stage.arrivalOf(first)).toBeUndefined()
      expect(stage.arrivalOf(second)).toBe(DRAG_MS.tabInDelay + DRAG_MS.tabStagger)
    } finally {
      vi.useRealTimers()
    }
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
    if (!shown) throw new Error('Missing selected tab')
    harness.failures.push(new Error('refused'))
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {})
    const plan = harness.model.planIntoCard(a, [shown], b, shown)
    stage.land({ targetId: b, plan, landsAt: undefined })
    stage.mergeCard(a, b)
    await settle()
    expect(stage.takeLanding()).toBeUndefined()
    expect(stage.landingCard.getSnapshot()).toBeUndefined()
    expect(stage.arrivalOf(shown)).toBeUndefined()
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
    // The body the tab had in the old card answers no keyboard request once the tab is out; its body in the new card does.
    const stored = harness.records.getSnapshot().components.get(second.componentId)
    if (stored === undefined) throw new Error('no tab')
    const signals = componentSignals(second.componentId, harness.model, new ValueSource(true))
    const left = bodyOccurrence(stored, harness.model, signals)
    const pendingOf = (body: ReturnType<typeof bodyOccurrence>) => {
      const { seq, taken } = body.source.getSnapshot().component.focusRequest.getSnapshot()
      return seq > taken
    }
    stage.detachTab(second.componentId, { x: 900, y: 600, w: source.w, h: source.h })
    expect(pendingOf(left)).toBe(false)
    await settle()
    const arrived = harness.records.getSnapshot().components.get(second.componentId)
    if (arrived === undefined) throw new Error('no moved tab')
    expect(pendingOf(bodyOccurrence(arrived, harness.model, signals))).toBe(true)
    left.dispose()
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
  it('is visible while some of the card shows in front, and viewed once its card is 「正在看」', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const opened = await harness.model.createCard({ at: { x: 0, y: 0 }, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    const release = harness.model.view.follow()
    const foreground = new ValueSource(true)
    const signals = componentSignals(opened.componentId, harness.model, foreground)
    const all = [signals.selected, signals.visible, signals.viewed, signals.focused]
    // Looked at for a second without a break before it counts (SEEN_AFTER_MS).
    expect(all.map(signal => signal.getSnapshot())).toEqual([true, true, false, false])
    vi.advanceTimersByTime(SEEN_AFTER_MS)
    expect(signals.viewed.getSnapshot()).toBe(true)
    // Half of it or less in sight is not looked at.
    harness.camera.set({ x: 300 * SEEN_SHARE, y: 0, zoom: 1 })
    expect([signals.visible.getSnapshot(), signals.viewed.getSnapshot()]).toEqual([true, false])
    // View-only zoom draws it, too small to read (S7).
    harness.camera.set({ x: 0, y: 0, zoom: 0.4 })
    vi.advanceTimersByTime(SEEN_AFTER_MS)
    expect(signals.viewed.getSnapshot()).toBe(false)
    harness.camera.set({ x: 5000, y: 0, zoom: 1 })
    expect(signals.visible.getSnapshot()).toBe(false)
    harness.camera.set({ x: 0, y: 0, zoom: 1 })
    foreground.set(false)
    expect(signals.visible.getSnapshot()).toBe(false)
    await harness.model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: true })
    foreground.set(true)
    vi.advanceTimersByTime(SEEN_AFTER_MS)
    expect([signals.selected.getSnapshot(), signals.visible.getSnapshot(), signals.viewed.getSnapshot()]).toEqual([false, false, false])
    release()
    vi.useRealTimers()
    // A tab its card does not show cannot hold the focus; once shown it can.
    harness.model.focus({ cardId: opened.cardId, componentId: opened.componentId }, false)
    expect(signals.focused.getSnapshot()).toBe(false)
    await harness.model.selectTab(opened.cardId, opened.componentId)
    harness.model.focus({ cardId: opened.cardId, componentId: opened.componentId }, false)
    expect(signals.focused.getSnapshot()).toBe(true)
  })

  it('is visible as the canvas counts it: a pinned card on the screen, and only the maximized card while one is (审查 5.2)', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType())
    const note = (x: number) => ({ at: { x, y: 0 }, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: String(x) } }, userInitiated: false } as const)
    const [covered, big] = [await harness.model.createCard(note(0)), await harness.model.createCard(note(400))]
    if (covered.status !== 'opened' || big.status !== 'opened') throw new Error('not opened')
    const foreground = new ValueSource(true)
    const signalsOf = (componentId: ComponentId) => componentSignals(componentId, harness.model, foreground)
    expect(signalsOf(covered.componentId).visible.getSnapshot()).toBe(true)
    harness.model.maximize(big.cardId)
    expect([signalsOf(covered.componentId).visible.getSnapshot(), signalsOf(big.componentId).visible.getSnapshot()]).toEqual([false, true])
    harness.model.restore()
    // Pinned to the screen, it stays in view however far the canvas pans.
    await harness.model.pinCard(covered.cardId, { x: 20, y: 60, w: 300, h: 200, scale: 1 })
    harness.camera.set({ x: 9000, y: 0, zoom: 1 })
    expect([signalsOf(covered.componentId).visible.getSnapshot(), signalsOf(big.componentId).visible.getSnapshot()]).toEqual([true, false])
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

  describe('with the focus in an embedded page, which sends the window nothing when it goes', () => {
    const CHECK_MS = 1000

    /** The focus goes into an element holding a page: the window blurs, the document keeps the focus. */
    function focusEmbedded(name: 'iframe' | 'webview') {
      vi.useFakeTimers()
      const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.body)
      const { source, dispose } = windowForeground(window)
      expect(vi.getTimerCount()).toBe(0)
      active.mockReturnValue(document.createElement(name))
      window.dispatchEvent(new Event('blur'))
      onTestFinished(() => {
        dispose()
        hasFocus.mockRestore()
        active.mockRestore()
        vi.useRealTimers()
      })
      return { source, dispose, hasFocus, active }
    }

    it.each(['iframe', 'webview'] as const)('sees the window go from an %s and come straight back into it', (name) => {
      const { source, hasFocus } = focusEmbedded(name)
      expect(source.getSnapshot()).toBe(true)
      hasFocus.mockReturnValue(false)
      vi.advanceTimersByTime(CHECK_MS)
      expect(source.getSnapshot()).toBe(false)
      hasFocus.mockReturnValue(true)
      vi.advanceTimersByTime(CHECK_MS)
      expect(source.getSnapshot()).toBe(true)
    })

    it('stops reading once the focus is back in the page itself', () => {
      const { active, hasFocus } = focusEmbedded('iframe')
      expect(vi.getTimerCount()).toBe(1)
      active.mockReturnValue(document.body)
      window.dispatchEvent(new Event('focus'))
      expect(vi.getTimerCount()).toBe(0)
      hasFocus.mockClear()
      vi.advanceTimersByTime(3 * CHECK_MS)
      expect(hasFocus).not.toHaveBeenCalled()
    })

    it('stops reading once the element is gone, though no event says so', () => {
      const { active } = focusEmbedded('iframe')
      active.mockReturnValue(document.body)
      vi.advanceTimersByTime(CHECK_MS)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('reads no more after it is disposed', () => {
      const { source, dispose, hasFocus } = focusEmbedded('iframe')
      dispose()
      expect(vi.getTimerCount()).toBe(0)
      hasFocus.mockReturnValue(false)
      vi.advanceTimersByTime(3 * CHECK_MS)
      expect(source.getSnapshot()).toBe(true)
    })
  })
})

describe('the follow stream ending', () => {
  it('reconnects after its baseline and fails before it', () => {
    expect(streamEndError(true).name).toBe('RemoteStreamCarrierError')
    expect(streamEndError(false).message).toBe('Canvas state stream ended before its opening snapshot')
  })
})
