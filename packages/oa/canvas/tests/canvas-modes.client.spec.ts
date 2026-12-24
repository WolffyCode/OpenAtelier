// @vitest-environment jsdom
/** Switching a canvas between the four modes (S14 三): back to 100%, the range from what is in sight, asking first. */
import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConfirmRequest } from '@openatelier/shell/client/contract'
import { CanvasModes, CanvasRange } from '../src/client/canvas-modes.ts'
import type { CanvasLocaleKey } from '../src/client/locales.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { ModeSketchesProps } from '../src/client/ui/ModeSketch.tsx'
import { NO_INSETS, type AreaInsets } from '../src/layout/world.ts'
import type { CanvasId, CanvasRecord, CardId } from '../src/types.ts'
import { CANVAS_ID, canvasHarness, settle, type HarnessOptions } from './support/canvas-harness.client.ts'
import { TOP_ROW_CLIP } from './support/memory-canvas.client.ts'
import { testNoteType } from './support/test-note.client.ts'
import { recordingReport, unreachable } from './support/waiting-writes.client.ts'

const CANVAS: CanvasRecord = { id: CANVAS_ID, name: '发版准备', color: 'blue', order: 0, status: 'open' }

/** A canvas the window does not show, left scrolled away and zoomed out, with a bar at its left. */
const OTHER: CanvasRecord = {
  id: brandString<CanvasId>('other-canvas'), name: '读论文', color: 'teal', order: 1, status: 'open', view: { camera: { x: 1000, y: 0, zoom: 0.5 } },
}
const OTHER_CLIP: AreaInsets = { ...TOP_ROW_CLIP, left: 40 }

/** The copy as its key and values, so a test reads which words were asked for. */
/** The keys of the sentences whose count and names are filled in strong: as templates, they keep both named. */
const MOVES_TEMPLATE_PREFIX = 'mode.askMoves'

function keyCopy(key: CanvasLocaleKey, values?: Record<string, unknown>): string {
  if (values !== undefined) return `${key} ${JSON.stringify(values)}`
  return key.startsWith(MOVES_TEMPLATE_PREFIX) ? `${key}: {count} / {names}` : key
}

/** A canvas 1000 × 800 at 100% with the modes over it; the question answers `answer`. */
async function modesWith(answer: boolean, options: HarnessOptions = {}) {
  const harness = canvasHarness({ ...options, snapshot: { canvases: [CANVAS, OTHER], cards: [], components: [] } })
  harness.model.registerType(testNoteType())
  const insets = new ValueSource({ ...NO_INSETS, clip: TOP_ROW_CLIP })
  const range = new CanvasRange({
    records: harness.records, canvas: harness.shownCanvas, area: harness.area, insets,
    insetsOn: () => ({ ...NO_INSETS, clip: OTHER_CLIP }),
  })
  // The harness's model reads its own range source; the plugin hands it the range itself.
  range.extent.subscribe(() => { harness.extent.set(range.extent.getSnapshot()) })
  const asked: ConfirmRequest[] = []
  const ask = vi.fn((question: ConfirmRequest) => {
    asked.push(question)
    return Promise.resolve(answer)
  })
  const modes = new CanvasModes({
    range,
    records: harness.records,
    canvas: harness.shownCanvas,
    camera: harness.cameraControl,
    cards: canvas => harness.model.worldPlacesOn(canvas),
    planFitInto: (canvas, bounds) => harness.model.planFitInto(canvas, bounds),
    drawnPlaceChanges: canvas => harness.model.drawnPlaceChanges(canvas),
    moveCards: (id, moves) => harness.model.moveCards(id, moves),
    cardNameOf: cardId => harness.model.cardNameOf(cardId)?.name,
    confirm: { ask },
    zoomChip: () => undefined,
    t: keyCopy,
  })
  const open = async (x: number, y: number): Promise<CardId> => {
    const result = await harness.model.createCard({ at: { x, y }, userInitiated: false })
    if (result.status !== 'opened') throw new Error(`not opened: ${result.status}`)
    return result.cardId
  }
  return { harness, range, modes, asked, open }
}

describe('switching the canvas mode (S14 三)', () => {
  it('keeps the cards where a window that shrank draws them when the canvas goes back to unlimited: in whole pixels, a card held at its least size at that size (C8b)', async () => {
    const { harness, modes, open } = await modesWith(true)
    await modes.setMode(CANVAS_ID, 'fixed')
    const near = await open(500, 450)
    const far = await open(1000, 450)
    const drawnOf = (cardId: CardId) => harness.model.drawn.getSnapshot().find(card => card.record.id === cardId)?.rect
    // The window shrinks: the cards are drawn to scale, the far one held at the least card.
    harness.area.set({ width: 700, height: 560 })
    const nearDrawn = drawnOf(near)
    const farDrawn = drawnOf(far)
    if (nearDrawn === undefined || farDrawn === undefined) throw new Error('the cards are not drawn')
    expect(nearDrawn.w).toBeLessThan(480)
    harness.area.set({ width: 400, height: 320 })
    const heldDrawn = drawnOf(far)
    expect(heldDrawn).toMatchObject({ w: 260, h: 180 })
    await modes.setMode(CANVAS_ID, 'free')
    expect(harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent).toBeUndefined()
    // Stored where they were drawn, in whole pixels, in the one write with the mode; drawn there now without a scale.
    const stored = harness.records.getSnapshot().cards.get(far)
    expect(stored).toMatchObject({ w: 260, h: 180, x: Math.round(heldDrawn?.x ?? 0), y: Math.round(heldDrawn?.y ?? 0) })
    expect(drawnOf(far)).toEqual({ x: stored?.x, y: stored?.y, w: stored?.w, h: stored?.h })
    for (const value of [stored?.x, stored?.y, harness.records.getSnapshot().cards.get(near)?.x]) expect(Number.isInteger(value)).toBe(true)
  })

  it('writes nothing more when the cards are drawn as stored (C8b)', async () => {
    const { harness, range, modes, open } = await modesWith(true)
    await modes.setMode(CANVAS_ID, 'fixed')
    await open(500, 450)
    const sentBefore = harness.sent.length
    await modes.setMode(CANVAS_ID, 'free')
    expect(harness.sent.length - sentBefore).toBe(1)
    expect(harness.model.drawnPlaceChanges({ canvasId: CANVAS_ID, extent: range.extent.getSnapshot() })).toEqual([])
  })

  it('switches at once when every card is in the new range, back at 100% with the range from what is in sight', async () => {
    const { harness, range, modes, asked, open } = await modesWith(true)
    await open(600, 500)
    harness.camera.set({ x: -50, y: -40, zoom: 0.5 })
    await modes.setMode(CANVAS_ID, 'fixed')
    expect(asked).toEqual([])
    const stored = harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent
    // At 100% around the middle (world 950, 760) the camera is at 450, 360; the card area is 12 in, from the top row's
    // line at 38 down, 976 × 750.
    expect(stored).toEqual({ mode: 'fixed', base: { left: 462, top: 398, right: 1438, bottom: 1148 } })
    expect(range.extent.getSnapshot()).toMatchObject({ mode: 'fixed', bounds: stored?.base })
    expect(harness.camera.getSnapshot()).toEqual({ x: 450, y: 360, zoom: 1 })
  })

  it('asks first when cards are outside, naming each and how it comes in, and leaves everything on no', async () => {
    const { harness, modes, asked, open } = await modesWith(false)
    // In sight at 100% the card area starts 12 in and 38 down: a card at the left or the top edge is outside.
    await open(0, 100)
    await open(5000, 0)
    const before = harness.records.getSnapshot()
    await modes.setMode(CANVAS_ID, 'right')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      title: 'mode.askTitle {"mode":"mode.right"}',
      body: [
        [{ text: 'mode.askRight' }],
        [
          { text: 'mode.askMovesRight: ' },
          { text: 'canvasMenu.oneCard', isStrong: true },
          { text: ' / ' },
          { text: 'mode.cardName {"name":"空白卡 2"}', isStrong: true },
        ],
      ],
      note: 'mode.askNote {"name":"发版准备"}',
      confirmLabel: 'mode.confirm {"mode":"mode.right"}',
      danger: false,
      align: 'end',
      width: 420,
    })
    expect(asked[0]?.items).toBeUndefined()
    // The sketch of now and after: the card that stays, and the one outside going in from where it is.
    expect(asked[0]?.titleIcon).toBeDefined()
    const sketch = (asked[0]?.figure as { props: ModeSketchesProps } | undefined)?.props
    expect(sketch?.staying).toHaveLength(1)
    // Growing right, the card above the range at 5000 comes down into it and keeps its place along.
    expect(sketch?.moves.map(move => [move.from.y, move.to.x, move.to.y >= 38])).toEqual([[0, 5000, true]])
    expect(sketch?.range).toEqual({ left: 0, top: 38, bottom: 788 })
    expect(harness.records.getSnapshot()).toBe(before)
  })

  it('moves the cards outside in once the user says yes, and back to the unlimited canvas moves none', async () => {
    const { harness, modes, open } = await modesWith(true)
    await open(0, 100)
    const outside = await open(0, 5000)
    await modes.setMode(CANVAS_ID, 'right')
    const extent = harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent
    expect(extent?.mode).toBe('right')
    const moved = harness.records.getSnapshot().cards.get(outside)
    expect((moved?.y ?? 0) + (moved?.h ?? 0)).toBeLessThanOrEqual(extent?.base.bottom ?? 0)
    await modes.setMode(CANVAS_ID, 'free')
    expect(harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent).toBeUndefined()
    expect(harness.records.getSnapshot().cards.get(outside)).toEqual(moved)
  })

  it('moves the cards outside in at once while the Host is away, the range and the moves waiting in that order (S16 一)', async () => {
    // No retry by the clock: a frame from the Host says it is back.
    const waiting = { store: { save: () => {} }, report: recordingReport(), limit: 200, retryLater: () => {} }
    const { harness, modes, open } = await modesWith(true, { waiting })
    await open(0, 100)
    const outside = await open(0, 5000)
    const sentBefore = harness.sent.length
    // Away for both: the range and the moves are each sent at once and neither gets through.
    harness.failures.push(unreachable(), unreachable())
    void modes.setMode(CANVAS_ID, 'right')
    await settle()
    const extent = harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent
    const moved = harness.records.getSnapshot().cards.get(outside)
    expect(extent?.mode).toBe('right')
    expect((moved?.y ?? 0) + (moved?.h ?? 0)).toBeLessThanOrEqual(extent?.base.bottom ?? 0)
    expect(harness.sent).toHaveLength(sentBefore)
    harness.externalWrite([{ type: 'create-canvas', id: 'other' as never, name: 'Other', color: 'blue' }])
    await settle()
    const kinds = harness.sent.slice(sentBefore).map(changes => changes.map(change => change.type))
    expect(kinds.at(0)).toContain('canvas-patch')
    expect(kinds.at(-1)).toEqual(['card-patch'])
  })

  it('switches a canvas the window does not show from where it was left, less its own bars, the window staying as it is', async () => {
    const { harness, modes, asked, open } = await modesWith(true)
    harness.shownCanvas.set(OTHER.id)
    const near = await open(1600, 500)
    const outside = await open(5000, 0)
    harness.shownCanvas.set(CANVAS_ID)
    harness.camera.set({ x: 7, y: 8, zoom: 1 })
    expect(await modes.setMode(OTHER.id, 'fixed')).toBe(true)
    // At 100% around the middle (world 2000, 800) it is at 1500, 400; its own left bar cuts cards at 40.
    const stored = harness.records.getSnapshot().canvases.get(OTHER.id)
    expect(stored?.extent).toEqual({ mode: 'fixed', base: { left: 1540, top: 438, right: 2488, bottom: 1188 } })
    expect(stored?.view?.camera).toEqual({ x: 1500, y: 400, zoom: 1 })
    expect(asked[0]?.note).toBe('mode.askNote {"name":"读论文"}')
    expect(asked[0]?.body?.[1]).toContainEqual({ text: 'mode.cardName {"name":"空白卡 2"}', isStrong: true })
    const moved = harness.records.getSnapshot().cards.get(outside)
    expect((moved?.x ?? 0) + (moved?.w ?? 0)).toBeLessThanOrEqual(2488)
    expect(harness.records.getSnapshot().cards.get(near)).toMatchObject({ x: 1600, y: 500 })
    expect(harness.camera.getSnapshot()).toEqual({ x: 7, y: 8, zoom: 1 })
    expect(harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent).toBeUndefined()
  })

  it('asks whoever it is told to, and says whether the canvas is in the mode', async () => {
    const { harness, modes, asked, open } = await modesWith(true)
    await open(0, 100)
    await open(5000, 0)
    const ask = vi.fn(() => Promise.resolve(false))
    expect(await modes.setMode(CANVAS_ID, 'right', undefined, ask)).toBe(false)
    expect(ask).toHaveBeenCalledOnce()
    expect(asked).toEqual([])
    expect(harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent).toBeUndefined()
    expect(await modes.setMode(brandString<CanvasId>('gone'), 'right')).toBe(false)
  })

  it('does nothing when the canvas is already in the mode', async () => {
    const { harness, modes } = await modesWith(true)
    const before = harness.records.getSnapshot()
    await modes.setMode(CANVAS_ID, 'free')
    expect(harness.records.getSnapshot()).toBe(before)
  })
})
