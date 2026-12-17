// @vitest-environment jsdom
/** Switching a canvas between the four modes (S14 三): back to 100%, the range from what is in sight, asking first. */
import { describe, expect, it, vi } from 'vitest'
import type { ConfirmRequest } from '@openatelier/shell/client/contract'
import { CanvasModes, CanvasRange } from '../src/client/canvas-modes.ts'
import type { CanvasLocaleKey } from '../src/client/locales.ts'
import { ValueSource } from '../src/client/observable.ts'
import { NO_INSETS, type AreaInsets } from '../src/layout/world.ts'
import { isPinned } from '../src/records.ts'
import type { CanvasRecord, CardId } from '../src/types.ts'
import { CANVAS_ID, canvasHarness } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'

const CANVAS: CanvasRecord = { id: CANVAS_ID, name: '发版准备', color: 'blue', order: 0, status: 'open' }

/** The copy as its key and values, so a test reads which words were asked for. */
function keyCopy(key: CanvasLocaleKey, values?: Record<string, unknown>): string {
  return values === undefined ? key : `${key} ${JSON.stringify(values)}`
}

/** A canvas 1000 × 800 at 100% with the modes over it; the question answers `answer`. */
async function modesWith(answer: boolean) {
  const harness = canvasHarness({ snapshot: { canvases: [CANVAS], cards: [], components: [] } })
  harness.model.registerType(testNoteType())
  const insets = new ValueSource<AreaInsets>(NO_INSETS)
  const range = new CanvasRange({ records: harness.records, canvas: harness.shownCanvas, area: harness.area, insets })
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
    cards: () => harness.model.drawn.getSnapshot().filter(card => !isPinned(card.record)).map(card => card.rect),
    planFitInto: bounds => harness.model.planFitInto(bounds),
    drawnPlaceChanges: () => harness.model.drawnPlaceChanges(),
    moveCards: moves => harness.model.moveCards(moves),
    cardNameOf: cardId => harness.model.cardNameOf(cardId)?.name,
    confirm: { ask },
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
    await modes.setMode('fixed')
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
    await modes.setMode('free')
    expect(harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent).toBeUndefined()
    // Stored where they were drawn, in whole pixels, in the one write with the mode; drawn there now without a scale.
    const stored = harness.records.getSnapshot().cards.get(far)
    expect(stored).toMatchObject({ w: 260, h: 180, x: Math.round(heldDrawn?.x ?? 0), y: Math.round(heldDrawn?.y ?? 0) })
    expect(drawnOf(far)).toEqual({ x: stored?.x, y: stored?.y, w: stored?.w, h: stored?.h })
    for (const value of [stored?.x, stored?.y, harness.records.getSnapshot().cards.get(near)?.x]) expect(Number.isInteger(value)).toBe(true)
  })

  it('writes nothing more when the cards are drawn as stored (C8b)', async () => {
    const { harness, modes, open } = await modesWith(true)
    await modes.setMode('fixed')
    await open(500, 450)
    const sentBefore = harness.sent.length
    await modes.setMode('free')
    expect(harness.sent.length - sentBefore).toBe(1)
    expect(harness.model.drawnPlaceChanges()).toEqual([])
  })

  it('switches at once when every card is in the new range, back at 100% with the range from what is in sight', async () => {
    const { harness, range, modes, asked, open } = await modesWith(true)
    await open(600, 500)
    harness.camera.set({ x: -50, y: -40, zoom: 0.5 })
    await modes.setMode('fixed')
    expect(asked).toEqual([])
    const stored = harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent
    // At 100% around the middle (world 950, 760) the camera is at 450, 360; the card area is 12 in, 46 down, 976 × 742.
    expect(stored).toEqual({ mode: 'fixed', base: { left: 462, top: 406, right: 1438, bottom: 1148 } })
    expect(range.extent.getSnapshot()).toMatchObject({ mode: 'fixed', bounds: stored?.base })
    expect(harness.camera.getSnapshot()).toEqual({ x: 450, y: 360, zoom: 1 })
  })

  it('asks first when cards are outside, naming each and how it comes in, and leaves everything on no', async () => {
    const { harness, modes, asked, open } = await modesWith(false)
    // In sight at 100% the card area starts 46 down: a card at the top edge would be outside too.
    await open(0, 100)
    await open(5000, 0)
    const before = harness.records.getSnapshot()
    await modes.setMode('right')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      title: 'mode.askTitle {"mode":"mode.right"}',
      body: 'mode.askRight',
      note: 'mode.askNote {"name":"发版准备"}',
      itemsTitle: 'mode.askItems {"count":1}',
      items: [{ label: '空白卡 2', state: 'mode.outside', tone: 'muted', after: 'mode.movedInRight' }],
      confirmLabel: 'mode.confirm {"mode":"mode.right"}',
      danger: false,
      align: 'end',
      width: 420,
    })
    expect(harness.records.getSnapshot()).toBe(before)
  })

  it('moves the cards outside in once the user says yes, and back to the unlimited canvas moves none', async () => {
    const { harness, modes, open } = await modesWith(true)
    await open(0, 100)
    const outside = await open(0, 5000)
    await modes.setMode('right')
    const extent = harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent
    expect(extent?.mode).toBe('right')
    const moved = harness.records.getSnapshot().cards.get(outside)
    expect((moved?.y ?? 0) + (moved?.h ?? 0)).toBeLessThanOrEqual(extent?.base.bottom ?? 0)
    await modes.setMode('free')
    expect(harness.records.getSnapshot().canvases.get(CANVAS_ID)?.extent).toBeUndefined()
    expect(harness.records.getSnapshot().cards.get(outside)).toEqual(moved)
  })

  it('does nothing when the canvas is already in the mode', async () => {
    const { harness, modes } = await modesWith(true)
    const before = harness.records.getSnapshot()
    await modes.setMode('free')
    expect(harness.records.getSnapshot()).toBe(before)
  })
})
