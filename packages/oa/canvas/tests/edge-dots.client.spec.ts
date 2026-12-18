/** The dots at the canvas's edges (S11 2.6): which cards get one, on which edge, where, and which merge. */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasMark } from '../src/canvases-contract.ts'
import type { CardId } from '../src/types.ts'
import { ValueSource } from '../src/client/observable.ts'
import { COUNT_DOT_INSET_PX, DOT_INSET_PX, EdgeMarks, edgeDots, edgeDotsOf, type MarkedCard } from '../src/client/edge-dots.ts'

const AREA = { width: 1440, height: 900 }
const NO_BARS = { top: 0, right: 0, bottom: 0, left: 0 }
const CAMERA = { x: 0, y: 0, zoom: 1 }
const REPLIED: CanvasMark = { level: 'info', word: '回了话' }
const WAITING: CanvasMark = { level: 'action', word: '等你批准' }
const cardId = (id: string) => brandString<CardId>(id)

function card(id: string, x: number, y: number, mark: CanvasMark = REPLIED, size = { w: 200, h: 100 }): MarkedCard {
  return { id: cardId(id), rect: { x, y, ...size }, mark }
}

describe('which cards get a dot', () => {
  it('gives one to a card less than half in sight, none to one more than half in sight', () => {
    const halfOut = card('half-out', 1440 - 90, 400)
    const mostlyIn = card('mostly-in', 1440 - 110, 400)
    expect(edgeDotsOf([halfOut, mostlyIn], CAMERA, AREA, NO_BARS).map(dot => dot.cards)).toEqual([[cardId('half-out')]])
  })
})

describe('where a dot goes', () => {
  it('sits on the edge the line from the middle to the card leaves by, 7 in from the edge', () => {
    const [right] = edgeDotsOf([card('east', 3000, 350)], CAMERA, AREA, NO_BARS)
    // From the middle (720, 450) toward the card's middle (3100, 400): out by the right edge, a little above the middle.
    expect(right).toMatchObject({ side: 'right', x: 1440 - DOT_INSET_PX })
    expect(right?.y).toBeCloseTo(450 - 50 * ((720 - DOT_INSET_PX) / (3100 - 720)))
    const [below] = edgeDotsOf([card('south', 620, 5000)], CAMERA, AREA, NO_BARS)
    expect(below).toMatchObject({ side: 'bottom', y: 900 - DOT_INSET_PX })
    expect(below?.x).toBeCloseTo(720)
  })

  it('keeps inside the bars', () => {
    const bars = { top: 40, right: 0, bottom: 0, left: 44 }
    const [left] = edgeDotsOf([card('west', -3000, 380)], CAMERA, AREA, bars)
    expect(left).toMatchObject({ side: 'left', x: 44 + DOT_INSET_PX })
    const [top] = edgeDotsOf([card('north', 640, -4000)], CAMERA, AREA, bars)
    expect(top).toMatchObject({ side: 'top', y: 40 + DOT_INSET_PX })
  })

  it('follows the camera', () => {
    const east = card('east', 3000, 350)
    expect(edgeDotsOf([east], { x: 2500, y: 0, zoom: 1 }, AREA, NO_BARS)).toEqual([])
    expect(edgeDotsOf([east], { x: 0, y: 0, zoom: 0.25 }, AREA, NO_BARS)).toEqual([])
  })
})

describe('dots close together', () => {
  it('merge into one with a count when 28 or less apart on one edge, showing the highest mark first', () => {
    const near = [card('a', 5000, 380), card('b', 5000, 420, WAITING), card('far', 5000, 3000)]
    const dots = edgeDotsOf(near, CAMERA, AREA, NO_BARS)
    expect(dots).toHaveLength(2)
    const [merged] = dots
    expect(merged).toMatchObject({ side: 'right', cards: [cardId('b'), cardId('a')], mark: WAITING, x: 1440 - COUNT_DOT_INSET_PX })
  })

  it('stay apart when more than 28 apart', () => {
    const apart = [card('a', 5000, -1000), card('b', 5000, 1500)]
    expect(edgeDotsOf(apart, CAMERA, AREA, NO_BARS)).toHaveLength(2)
  })
})

describe('the marks of several plugins', () => {
  it('give each card the highest level, at the same level the source registered first, and go when released', () => {
    const marks = new EdgeMarks()
    const first = new ValueSource<ReadonlyMap<CardId, CanvasMark>>(new Map([[cardId('a'), REPLIED]]))
    const second = new ValueSource<ReadonlyMap<CardId, CanvasMark>>(new Map([
      [cardId('a'), { level: 'info', word: '跑完了' }], [cardId('b'), WAITING],
    ]))
    marks.register(first)
    const release = marks.register(second)
    expect([...marks.merged.getSnapshot()]).toEqual([[cardId('a'), REPLIED], [cardId('b'), WAITING]])
    first.set(new Map([[cardId('a'), REPLIED], [cardId('b'), { level: 'info', word: '回了话' }]]))
    expect(marks.merged.getSnapshot().get(cardId('b'))).toEqual(WAITING)
    release()
    expect([...marks.merged.getSnapshot().keys()]).toEqual([cardId('a'), cardId('b')])
    expect(marks.merged.getSnapshot().get(cardId('b'))).toEqual(REPLIED)
  })

  it('draw none while a card is maximized, and none for a pinned card', () => {
    const marked = new ValueSource<ReadonlyMap<CardId, CanvasMark>>(new Map([[cardId('east'), REPLIED], [cardId('pinned'), REPLIED]]))
    const drawn = new ValueSource([
      { record: { id: cardId('east') }, rect: { x: 3000, y: 350, w: 200, h: 100 } },
      { record: { id: cardId('pinned'), pinned: { x: 0, y: 0, w: 200, h: 100, scale: 1 } }, rect: { x: 3000, y: 800, w: 200, h: 100 } },
    ])
    const maximized = new ValueSource<CardId | undefined>(undefined)
    const dots = edgeDots({
      marks: marked, drawn, camera: new ValueSource(CAMERA), area: new ValueSource(AREA), insets: new ValueSource(NO_BARS), maximized,
    })
    expect(dots.getSnapshot().map(dot => dot.cards)).toEqual([[cardId('east')]])
    maximized.set(cardId('east'))
    expect(dots.getSnapshot()).toEqual([])
  })
})
