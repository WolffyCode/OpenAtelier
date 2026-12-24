import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConfirmRequest } from '@openatelier/shell/client/contract'
import { CanvasDesigns, DEFAULT_DESIGN } from '../src/client/canvas-design.ts'
import { DESIGN_UNDO_MS, DesignPageModel, type DesignPageOptions } from '../src/client/design-page-model.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { CanvasBarLayout, CanvasDefaults, CanvasId, CanvasRecord } from '../src/types.ts'
import { memoryCanvas } from './support/memory-canvas.client.ts'

const NOTHING = { start: [], end: [] }
const SYSTEM: CanvasBarLayout = { top: NOTHING, left: NOTHING, right: { start: ['settings'], end: [] }, bottom: { start: [], end: ['zoom'] } }
const OWN: CanvasBarLayout = { ...SYSTEM, left: { start: ['search'], end: [] } }
const A = brandString<CanvasId>('a')
const B = brandString<CanvasId>('b')
const C = brandString<CanvasId>('c')

function canvasOf(id: CanvasId, order: number, fields: Partial<CanvasRecord> = {}): CanvasRecord {
  return { id, name: `Canvas ${id}`, color: 'purple', order, status: 'open', ...fields }
}

const THREE = [canvasOf(A, 0), canvasOf(B, 1, { barLayout: OWN, extent: { mode: 'right', base: { left: 0, top: 0, bottom: 1 } } }), canvasOf(C, 2)]

/** The page over an in-memory Host, the window showing the first canvas. */
function pageOf(options: { canvases?: readonly CanvasRecord[]; defaults?: CanvasDefaults; setMode?: DesignPageOptions['setMode'] } = {}) {
  const { canvases = THREE, defaults, setMode = vi.fn(() => Promise.resolve(true)) } = options
  const memory = memoryCanvas({
    snapshot: { canvases, cards: [], components: [], ...defaults === undefined ? {} : { defaults } }, notifyUnsupported: () => {},
  })
  const isConnected = new ValueSource(true)
  const openMarket = vi.fn()
  const page = new DesignPageModel({
    records: memory.records, designs: new CanvasDesigns(memory.records, SYSTEM), shown: new ValueSource(A), isConnected, setMode,
    newCanvasName: () => 'New canvas', openMarket,
  })
  onTestFinished(page.view.subscribe(() => {}))
  const stored = (id: CanvasId) => memory.records.getSnapshot().canvases.get(id)
  const settled = async (writes: number) => { await vi.waitFor(() => { expect(memory.sent).toHaveLength(writes) }) }
  const view = () => page.view.getSnapshot()
  const bars = () => page.bars.getSnapshot()
  return { page, memory, isConnected, openMarket, stored, settled, view, bars }
}

describe('what the page lists', () => {
  it('opens on the canvas shown, the default first and what each has beside its name', () => {
    const { view, bars } = pageOf()
    expect(view().defaultRow).toMatchObject({ mode: 'free', hasOwnBars: false, isPicked: false })
    expect(view().rows.map(row => [row.target, row.mode, row.hasOwnBars, row.isPicked, row.isShown])).toEqual([
      [A, 'free', false, true, true], [B, 'right', true, false, false], [C, 'free', false, false, false],
    ])
    expect(view()).toMatchObject({ canSearch: false, canMakeDefault: false, canRestoreDefault: false, followers: 2 })
    expect(bars()).toMatchObject({ subject: A, layout: SYSTEM, isHidden: false, name: 'Canvas a', isZoomLocked: false })
  })

  it('shows all of what is picked without the window going there, and goes back to the canvas shown when it is deleted or the page is left', () => {
    const { page, memory, view, bars } = pageOf()
    page.pick(B)
    expect(view()).toMatchObject({ picked: { target: B, mode: 'right' }, canMakeDefault: true })
    expect(bars()).toMatchObject({ subject: B, layout: OWN, isZoomLocked: true })
    memory.externalWrite([{ type: 'delete-canvas', id: B }])
    expect(view().picked.target).toBe(A)
    page.pick(DEFAULT_DESIGN)
    expect(bars()).toMatchObject({ subject: DEFAULT_DESIGN, name: 'New canvas', color: undefined, isHidden: false })
    page.leave()
    expect(view().picked.target).toBe(A)
  })

  it('can be searched once there are more than eight, the default staying', () => {
    const many = Array.from({ length: 9 }, (_, index) => canvasOf(brandString<CanvasId>(`n${String(index)}`), index + 1))
    const { page, view } = pageOf({ canvases: [canvasOf(A, 0), ...many] })
    expect(view().canSearch).toBe(true)
    page.search(' N3 ')
    expect(view().rows.map(row => row.target)).toEqual(['n3'])
    expect(view().picked.target).toBe(A)
  })
})

describe('changing the bars', () => {
  it('gives a canvas bars of its own, and has it follow the default again once they are the same', async () => {
    const { page, stored, settled } = pageOf()
    page.bars.setLayout(OWN)
    expect(stored(A)?.barLayout).toEqual(OWN)
    page.bars.setLayout(SYSTEM)
    await settled(2)
    expect(stored(A) && Object.hasOwn(stored(A) ?? {}, 'barLayout')).toBe(false)
  })

  it('changes the canvases following the default along with it, their modes and the others staying', async () => {
    const { page, memory, stored, settled } = pageOf()
    page.pick(DEFAULT_DESIGN)
    page.setMode('fixed')
    page.bars.setLayout(OWN)
    await settled(2)
    expect(memory.records.getSnapshot().defaults).toEqual({ id: 'new-canvas', mode: 'fixed', barLayout: OWN })
    page.pick(C)
    expect(page.bars.getSnapshot().layout).toEqual(OWN)
    expect(page.view.getSnapshot().picked).toMatchObject({ mode: 'free', hasOwnBars: false })
    expect(stored(B)?.barLayout).toEqual(OWN)
  })

  it('hides the bars of the canvas picked, not of the one shown', async () => {
    const { page, stored, view, settled } = pageOf()
    page.pick(C)
    page.toggleHidden()
    expect(view().isHidden).toBe(true)
    page.toggleHidden()
    await settled(2)
    expect(view().isHidden).toBe(false)
    expect(stored(A)?.barsHidden).toBeUndefined()
  })
})

describe('the default', () => {
  it('takes the mode and bars of a canvas in one write, says how many others change, and all of it can be taken back in one', async () => {
    const before: CanvasDefaults = { id: 'new-canvas', mode: 'down' }
    const { page, memory, stored, settled } = pageOf({ defaults: before })
    page.pick(B)
    page.makeDefault()
    await settled(1)
    expect(memory.records.getSnapshot().defaults).toEqual({ id: 'new-canvas', mode: 'right', barLayout: OWN })
    expect(stored(B)?.barLayout).toBeUndefined()
    expect(page.done.getSnapshot()).toEqual({ kind: 'made-default', followers: 2 })
    expect(page.view.getSnapshot().canMakeDefault).toBe(false)
    page.undo()
    await settled(2)
    expect(memory.records.getSnapshot().defaults).toEqual(before)
    expect(stored(B)?.barLayout).toEqual(OWN)
    expect(page.done.getSnapshot()).toBeUndefined()
  })

  it('takes only the mode of a canvas that follows its bars', async () => {
    const extent = { mode: 'fixed' as const, base: { left: 0, top: 0, right: 1, bottom: 1 } }
    const { page, memory, settled } = pageOf({ canvases: [canvasOf(A, 0, { extent }), canvasOf(C, 1)] })
    page.makeDefault()
    await settled(1)
    expect(memory.records.getSnapshot().defaults).toEqual({ id: 'new-canvas', mode: 'fixed' })
    expect(page.done.getSnapshot()).toEqual({ kind: 'made-default', followers: 0 })
  })

  it('goes back to what the software comes with, and a canvas to the default, each with a way back for six seconds', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { page, memory, stored } = pageOf({ defaults: { id: 'new-canvas', mode: 'right', barLayout: SYSTEM } })
    page.pick(DEFAULT_DESIGN)
    expect(page.view.getSnapshot().canRestoreDefault).toBe(true)
    page.restoreDefault()
    await vi.advanceTimersByTimeAsync(0)
    expect(memory.records.getSnapshot().defaults).toBeUndefined()
    expect(page.view.getSnapshot().canRestoreDefault).toBe(false)
    page.pick(B)
    expect(page.done.getSnapshot()).toBeUndefined()
    page.followDefault()
    await vi.advanceTimersByTimeAsync(DESIGN_UNDO_MS - 1)
    expect(page.done.getSnapshot()).toEqual({ kind: 'followed-default' })
    page.undo()
    await vi.advanceTimersByTimeAsync(0)
    expect(stored(B)?.barLayout).toEqual(OWN)
    page.followDefault()
    await vi.advanceTimersByTimeAsync(DESIGN_UNDO_MS)
    expect(page.done.getSnapshot()).toBeUndefined()
  })
})

describe('what does not go through', () => {
  it('takes back what the Host refuses, says so and tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => { vi.restoreAllMocks() })
    const { page, memory, stored, settled } = pageOf()
    page.pick(B)
    memory.failures.push(new Error('no disk'))
    page.makeDefault()
    await vi.waitFor(() => { expect(page.failure.getSnapshot()).toBe('bars') })
    expect(page.done.getSnapshot()).toBeUndefined()
    expect(memory.records.getSnapshot().defaults).toBeUndefined()
    expect(stored(B)?.barLayout).toEqual(OWN)
    page.retry()
    await settled(1)
    expect(page.failure.getSnapshot()).toBeUndefined()
    expect(memory.records.getSnapshot().defaults?.mode).toBe('right')
  })

  it('asks on the page before cards move, and answers no when the page is left', async () => {
    const request = { title: 'Switch?' } as ConfirmRequest
    const answers: boolean[] = []
    const setMode = vi.fn<DesignPageOptions['setMode']>(async (_id, _mode, ask) => {
      const isConfirmed = await ask(request)
      answers.push(isConfirmed)
      return isConfirmed
    })
    const { page } = pageOf({ setMode })
    page.setMode('fixed')
    expect(page.question.getSnapshot()?.request).toBe(request)
    page.question.getSnapshot()?.confirm()
    page.setMode('fixed')
    page.leave()
    await vi.waitFor(() => { expect(answers).toEqual([true, false]) })
    expect(page.question.getSnapshot()).toBeUndefined()
    expect(setMode).toHaveBeenCalledWith(A, 'fixed', expect.any(Function))
  })
})
