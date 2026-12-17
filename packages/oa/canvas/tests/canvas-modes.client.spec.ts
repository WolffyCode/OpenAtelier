// @vitest-environment jsdom
/** Switching a canvas between the four modes (S14 三): back to 100%, the range from what is in sight, asking first. */
import { describe, expect, it, vi } from 'vitest'
import type { ConfirmRequest } from '@openatelier/shell/client/contract'
import { CanvasModes, CanvasRange } from '../src/client/canvas-modes.ts'
import type { CanvasLocaleKey } from '../src/client/locales.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { ModeSketchesProps } from '../src/client/ui/ModeSketch.tsx'
import { NO_INSETS, type AreaInsets } from '../src/layout/world.ts'
import { isPinned } from '../src/records.ts'
import type { CanvasRecord, CardId } from '../src/types.ts'
import { CANVAS_ID, canvasHarness } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'

const CANVAS: CanvasRecord = { id: CANVAS_ID, name: '发版准备', color: 'blue', order: 0, status: 'open' }

/** The copy as its key and values, so a test reads which words were asked for. */
/** The keys of the sentences whose count and names are filled in strong: as templates, they keep both named. */
const MOVES_TEMPLATE_PREFIX = 'mode.askMoves'

function keyCopy(key: CanvasLocaleKey, values?: Record<string, unknown>): string {
  if (values !== undefined) return `${key} ${JSON.stringify(values)}`
  return key.startsWith(MOVES_TEMPLATE_PREFIX) ? `${key}: {count} / {names}` : key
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
    cards: () => harness.model.drawn.getSnapshot().map(card => card.record).filter(card => !isPinned(card)),
    planFitInto: bounds => harness.model.planFitInto(bounds),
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
    expect(sketch?.moves.map(move => [move.from.y, move.to.x, move.to.y >= 46])).toEqual([[0, 5000, true]])
    expect(sketch?.range).toEqual({ left: 0, top: 46, bottom: 788 })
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
