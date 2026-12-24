import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CanvasBars } from '../src/client/canvas-bars.ts'
import { CanvasDesigns } from '../src/client/canvas-design.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { CanvasId, CanvasRecord } from '../src/types.ts'
import { memoryCanvas } from './support/memory-canvas.client.ts'

const LEFT_SEARCH = {
  top: { start: [], end: [] }, left: { start: ['search'], end: [] }, right: { start: [], end: [] }, bottom: { start: [], end: [] },
}

/** What the software comes with. */
const SYSTEM = { ...LEFT_SEARCH, left: { start: [], end: [] }, bottom: { start: [], end: ['zoom'] } }

function canvasOf(name: string, order: number, fields: Partial<CanvasRecord> = {}): CanvasRecord {
  return { id: brandString<CanvasId>(name), name, color: 'purple', order, status: 'open', ...fields }
}

/** Two canvases on an in-memory Host, A with its own bars, and a window showing one of them. */
function barsOf(shownFirst: 'a' | 'b') {
  const memory = memoryCanvas({
    snapshot: { canvases: [canvasOf('a', 0, { barLayout: LEFT_SEARCH }), canvasOf('b', 1)], cards: [], components: [] },
    notifyUnsupported: () => {},
  })
  const shown = new ValueSource(brandString<CanvasId>(shownFirst))
  const openDesign = new ValueSource<(() => void) | undefined>(undefined)
  return { bars: new CanvasBars(memory.records, new CanvasDesigns(memory.records, SYSTEM), shown, openDesign), memory, shown }
}

describe('the bars of the canvas shown (S11 1.4 第 6 条)', () => {
  it('reads the shown canvas\'s own bars, the default for one without, and changes with the canvas shown', () => {
    const { bars, shown } = barsOf('a')
    const listener = vi.fn()
    bars.subscribe(listener)
    expect(bars.getSnapshot()).toEqual({ layout: LEFT_SEARCH, isHidden: false })
    shown.set(brandString<CanvasId>('b'))
    expect(bars.getSnapshot()).toEqual({ layout: SYSTEM, isHidden: false })
    expect(listener).toHaveBeenCalledOnce()
  })

  it('writes a change to the shown canvas only, and puts it back on the default with undefined', async () => {
    const { bars, memory } = barsOf('b')
    bars.setLayout(LEFT_SEARCH)
    bars.setHidden(true)
    expect(bars.getSnapshot()).toEqual({ layout: LEFT_SEARCH, isHidden: true })
    bars.setLayout(undefined)
    bars.setHidden(false)
    await vi.waitFor(() => { expect(memory.sent).toHaveLength(4) })
    expect(memory.sent.flat()).toEqual([
      { type: 'canvas-patch', id: 'b', fields: { barLayout: LEFT_SEARCH } },
      { type: 'canvas-patch', id: 'b', fields: { barsHidden: true } },
      { type: 'canvas-patch', id: 'b', fields: { barLayout: null } },
      { type: 'canvas-patch', id: 'b', fields: { barsHidden: null } },
    ])
    expect(memory.records.getSnapshot().canvases.get('a')?.barLayout).toEqual(LEFT_SEARCH)
  })

  it('follows the user\'s default while it has none of its own, and follows it again once put back as it has them', async () => {
    const { bars, memory } = barsOf('b')
    const listener = vi.fn()
    bars.subscribe(listener)
    memory.externalWrite([{ type: 'defaults-patch', fields: { barLayout: LEFT_SEARCH } }])
    expect(bars.getSnapshot().layout).toEqual(LEFT_SEARCH)
    expect(listener).toHaveBeenCalledOnce()
    bars.setLayout(SYSTEM)
    expect(memory.records.getSnapshot().canvases.get('b')?.barLayout).toEqual(SYSTEM)
    bars.setLayout(LEFT_SEARCH)
    await vi.waitFor(() => { expect(memory.sent).toHaveLength(2) })
    expect(memory.sent.at(-1)).toEqual([{ type: 'canvas-patch', id: 'b', fields: { barLayout: null } }])
  })

  it('keeps the same value when the record is written again with the same bars, as every write of it is', () => {
    const { bars, memory } = barsOf('a')
    const before = bars.getSnapshot()
    void memory.records.write([{ type: 'canvas-patch', id: brandString<CanvasId>('a'), fields: { name: 'renamed' } }])
    expect(bars.getSnapshot()).toBe(before)
  })
})
