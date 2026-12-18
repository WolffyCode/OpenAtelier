// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ValueSource } from '../src/client/observable.ts'
import { StageController } from '../src/client/stage.ts'
import { MAXIMIZED_GAP } from '../src/client/ui/screen-placement.ts'
import { CARD_HEAD_HEIGHT } from '../src/layout/world.ts'
import type { CardId, ScreenRect } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'
import { recordingShell } from './support/stage-services.client.ts'

const NOTHING_OVER: readonly ScreenRect[] = []

/** A stage on the in-memory canvas, at 100% from the world's origin, with menus that open nothing. */
function stageOf(harness: ReturnType<typeof canvasHarness>): StageController {
  harness.model.registerType(testNoteType())
  return new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), {
    open: () => {},
    close: () => {},
    opener: new ValueSource<string | null>(null),
  }, recordingShell().services)
}

/** A card put where the test says, 400 × 300 in the world. */
async function cardAt(harness: ReturnType<typeof canvasHarness>, x: number, y: number): Promise<CardId> {
  const opened = await harness.model.createCard({ at: { x: 0, y: 0 }, userInitiated: false })
  if (opened.status !== 'opened') throw new Error('no card')
  await harness.model.moveCard(opened.cardId, { x, y, w: 400, h: 300 })
  await settle()
  return opened.cardId
}

describe('the card header under a dragged card or tab, from the model (拖出页签的长帧)', () => {
  it('finds another card\'s header, not its body, and never the card dragged', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 0, 0)
    const other = await cardAt(harness, 500, 100)
    expect(stage.headerCardAt({ x: 600, y: 100 + CARD_HEAD_HEIGHT / 2 }, dragged, NOTHING_OVER)).toBe(other)
    expect(stage.headerCardAt({ x: 600, y: 100 + CARD_HEAD_HEIGHT + 1 }, dragged, NOTHING_OVER)).toBeUndefined()
    expect(stage.headerCardAt({ x: 100, y: 10 }, dragged, NOTHING_OVER)).toBeUndefined()
    expect(stage.headerCardAt({ x: 100, y: 10 }, other, NOTHING_OVER)).toBe(dragged)
    expect(stage.headerCardAt({ x: 950, y: 10 }, dragged, NOTHING_OVER)).toBeUndefined()
  })

  it('finds no header under what lies over the canvas: a bar, a menu, a question, the sessions panel', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 600, 500)
    const other = await cardAt(harness, 0, 0)
    const sessionsPanel = { x: 100, y: 0, w: 80, h: 200 }
    const leftBar = { x: 0, y: 0, w: 44, h: 800 }
    expect(stage.headerCardAt({ x: 120, y: 10 }, dragged, [sessionsPanel])).toBeUndefined()
    expect(stage.headerCardAt({ x: 20, y: 10 }, dragged, [leftBar])).toBeUndefined()
    // Beside them, the header is the card's.
    expect(stage.headerCardAt({ x: 300, y: 10 }, dragged, [sessionsPanel, leftBar])).toBe(other)
  })

  it('counts a header half under another card only where it shows', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 600, 500)
    const below = await cardAt(harness, 0, 0)
    const above = await cardAt(harness, 200, -100)
    harness.model.raise(above)
    await settle()
    // Below's header: from x 0 to 200 it shows, from 200 on above's body lies over it.
    expect(stage.headerCardAt({ x: 150, y: 10 }, dragged, NOTHING_OVER)).toBe(below)
    expect(stage.headerCardAt({ x: 250, y: 10 }, dragged, NOTHING_OVER)).toBeUndefined()
    harness.model.raise(below)
    await settle()
    expect(stage.headerCardAt({ x: 250, y: 10 }, dragged, NOTHING_OVER)).toBe(below)
  })

  it('puts a pinned card above every card in the world, its header at the zoom it was pinned at', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 2000, 2000)
    const world = await cardAt(harness, 0, 0)
    const pinned = await cardAt(harness, 3000, 3000)
    await harness.model.pinCard(pinned, { x: 50, y: 0, w: 200, h: 150, scale: 0.5 })
    harness.model.raise(world)
    await settle()
    expect(stage.headerCardAt({ x: 100, y: 10 }, dragged, NOTHING_OVER)).toBe(pinned)
    expect(stage.headerCardAt({ x: 100, y: CARD_HEAD_HEIGHT * 0.5 + 1 }, dragged, NOTHING_OVER)).toBeUndefined()
    expect(stage.headerCardAt({ x: 20, y: 10 }, dragged, NOTHING_OVER)).toBe(world)
  })

  it('puts a maximized card above everything, filling the canvas 10 in, its header at 100%', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 2000, 2000)
    const world = await cardAt(harness, 0, 0)
    const pinned = await cardAt(harness, 3000, 3000)
    await harness.model.pinCard(pinned, { x: 50, y: 0, w: 200, h: 150, scale: 1 })
    const maximized = await cardAt(harness, 4000, 4000)
    harness.model.maximize(maximized)
    expect(stage.headerCardAt({ x: 100, y: MAXIMIZED_GAP + CARD_HEAD_HEIGHT / 2 }, dragged, NOTHING_OVER)).toBe(maximized)
    expect(stage.headerCardAt({ x: 100, y: MAXIMIZED_GAP + CARD_HEAD_HEIGHT + 1 }, dragged, NOTHING_OVER)).toBeUndefined()
    // In its gap the cards under it still show.
    expect(stage.headerCardAt({ x: 100, y: MAXIMIZED_GAP / 2 }, dragged, NOTHING_OVER)).toBe(pinned)
    expect(stage.headerCardAt({ x: 5, y: 5 }, dragged, NOTHING_OVER)).toBe(world)
  })

  it.each([0.5, 0.2])('turns world places into the screen through a zoomed and panned camera (%s)', async (zoom) => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 9000, 9000)
    const other = await cardAt(harness, 1000, 600)
    harness.camera.set({ x: 800, y: 400, zoom })
    const isFace = zoom < 0.3
    stage.camera.tier.set(isFace ? 'summary' : 'normal')
    // The card's top-left on the screen: (1000 − 800) × zoom, (600 − 400) × zoom.
    const left = (1000 - 800) * zoom
    const top = (600 - 400) * zoom
    expect(stage.headerCardAt({ x: left + 1, y: top + 1 }, dragged, NOTHING_OVER)).toBe(other)
    expect(stage.headerCardAt({ x: left - 1, y: top + 1 }, dragged, NOTHING_OVER)).toBeUndefined()
    expect(stage.headerCardAt({ x: left + 400 * zoom - 1, y: top + 1 }, dragged, NOTHING_OVER)).toBe(other)
    expect(stage.headerCardAt({ x: left + 400 * zoom + 1, y: top + 1 }, dragged, NOTHING_OVER)).toBeUndefined()
    // Below the header: the card's body at 50%; on the summary face at 20% the whole card is its header (C1).
    const belowHead = { x: left + 1, y: top + CARD_HEAD_HEIGHT * zoom + 2 }
    expect(stage.headerCardAt(belowHead, dragged, NOTHING_OVER)).toBe(isFace ? other : undefined)
  })

  it('finds a header where a fixed screen draws its card, scaled down for a smaller window, not where it is stored (C8b)', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const dragged = await cardAt(harness, 100, 900)
    const other = await cardAt(harness, 1000, 800)
    // The range was laid out twice as large as it is now: cards are drawn at half their stored places.
    harness.extent.set({ mode: 'fixed', bounds: { left: 0, top: 0, right: 1000, bottom: 800 }, base: { left: 0, top: 0, right: 2000, bottom: 1600 } })
    const drawn = harness.model.drawn.getSnapshot().find(card => card.record.id === other)
    expect(drawn?.rect).toMatchObject({ x: 500, y: 400 })
    expect(stage.headerCardAt({ x: 510, y: 400 + CARD_HEAD_HEIGHT / 2 }, dragged, NOTHING_OVER)).toBe(other)
    expect(stage.headerCardAt({ x: 1010, y: 800 + CARD_HEAD_HEIGHT / 2 }, dragged, NOTHING_OVER)).toBeUndefined()
  })
})
