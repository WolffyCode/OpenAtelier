// @vitest-environment jsdom
/** Cards moved and resized on a canvas with a range (S14 五, 图 11): stopped at its edge, which lights along the card. */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasExtent } from '../src/extent.ts'
import { ValueSource } from '../src/client/observable.ts'
import { StageController } from '../src/client/stage.ts'
import type { CardId } from '../src/types.ts'
import { canvasHarness } from './support/canvas-harness.client.ts'
import { recordingClosing } from './support/card-closing.client.ts'

const SCREEN: CanvasExtent = { mode: 'fixed', bounds: { left: 0, top: 0, right: 1000, bottom: 800 } }
const CARD = { x: 600, y: 100, w: 300, h: 200 }
const CARD_ID = brandString<CardId>('card-1')

/** A stage on the in-memory canvas with a range, with menus that open nothing. */
function stageWith(extent?: CanvasExtent): StageController {
  const harness = canvasHarness(extent === undefined ? {} : { extent })
  return new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), {
    open: () => {},
    close: () => {},
    opener: new ValueSource<string | null>(null),
  }, recordingClosing().services)
}

describe('a card moved or resized against the range (S14 五)', () => {
  it('stops a moved card at the edge it is dragged past and lights that edge along the card, until the move ends', () => {
    const stage = stageWith(SCREEN)
    const place = stage.movedPlace(CARD_ID, { ...CARD, x: 900 }, false)
    expect(place).toEqual({ ...CARD, x: 700 })
    expect(stage.boundsHits.getSnapshot()).toEqual([{ side: 'right', at: 1000, from: 100, to: 300 }])
    stage.endMove()
    expect(stage.boundsHits.getSnapshot()).toEqual([])
  })

  it('stops a resized side at the edge, the opposite side staying where it is', () => {
    const stage = stageWith(SCREEN)
    const place = stage.resizedPlace(CARD_ID, { ...CARD, w: 500, h: 800 }, 'se', { w: 260, h: 180 }, false)
    expect(place).toEqual({ x: 600, y: 100, w: 400, h: 700 })
    expect(stage.boundsHits.getSnapshot().map(hit => hit.side)).toEqual(['right', 'bottom'])
  })

  it('leaves cards on the unlimited canvas wherever they are dragged, with nothing lit', () => {
    const stage = stageWith()
    expect(stage.movedPlace(CARD_ID, { ...CARD, x: 5000 }, false)).toEqual({ ...CARD, x: 5000 })
    expect(stage.boundsHits.getSnapshot()).toEqual([])
  })
})
