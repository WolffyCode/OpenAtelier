import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CameraStore } from '../src/client/camera-store.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { CanvasId, CanvasRecord, CardId } from '../src/types.ts'
import { memoryCanvas } from './support/memory-canvas.client.ts'

const [here, there] = [brandString<CanvasId>('here'), brandString<CanvasId>('there')]
const focusCard = brandString<CardId>('focus')

function canvasOf(id: CanvasId, order: number, fields: Partial<CanvasRecord> = {}): CanvasRecord {
  return { id, name: id, color: '#955ae0', order, status: 'open', ...fields }
}

/** A camera store over an in-memory Host showing `here`, whose focus on each canvas the test sets. */
function storeOf(canvases: readonly CanvasRecord[]) {
  const memory = memoryCanvas({ snapshot: { canvases, cards: [], components: [] }, notifyUnsupported: () => {} })
  const shown = new ValueSource<CanvasId>(here)
  const camera = CameraStore.source()
  const focus = new Map<CanvasId, CardId>()
  const store = new CameraStore({ camera, canvas: shown, records: memory.records, focusedCardOn: id => focus.get(id) })
  const viewOf = (id: CanvasId) => memory.records.getSnapshot().canvases.get(id)?.view
  return { memory, shown, camera, focus, store, viewOf }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('where a canvas was left (C7, S13 §11)', () => {
  it('starts each canvas at the camera it was left at, at home when it has none, the zoom clamped', () => {
    const left = { camera: { x: 4, y: 5, zoom: 9 } }
    const { camera, shown, store } = storeOf([canvasOf(here, 0, { view: left }), canvasOf(there, 1)])
    expect(camera.getSnapshot()).toEqual({ x: 4, y: 5, zoom: 2 })
    shown.set(there)
    expect(camera.getSnapshot()).toEqual({ x: 0, y: 0, zoom: 1 })
    store.dispose()
  })

  it('writes the camera and the focused card once the camera rests for a second, on the Host', () => {
    const { camera, focus, store, viewOf, memory } = storeOf([canvasOf(here, 0)])
    const write = vi.spyOn(memory.records, 'write')
    focus.set(here, focusCard)
    camera.set({ x: 1, y: 1, zoom: 1 })
    camera.set({ x: 2, y: 2, zoom: 1 })
    vi.advanceTimersByTime(999)
    expect(viewOf(here)).toBeUndefined()
    vi.advanceTimersByTime(1)
    expect(viewOf(here)).toEqual({ camera: { x: 2, y: 2, zoom: 1 }, focusCardId: 'focus' })
    expect(write).toHaveBeenCalledOnce()
    store.flush()
    expect(write).toHaveBeenCalledOnce()
    store.dispose()
  })

  it('writes the canvas left when the window switches, and shows the other canvas where it was left', () => {
    const leftThere = { view: { camera: { x: 7, y: 8, zoom: 0.5 } } }
    const { camera, shown, store, viewOf } = storeOf([canvasOf(here, 0), canvasOf(there, 1, leftThere)])
    camera.set({ x: 1, y: 2, zoom: 1 })
    shown.set(there)
    expect(viewOf(here)).toEqual({ camera: { x: 1, y: 2, zoom: 1 } })
    expect(camera.getSnapshot()).toEqual({ x: 7, y: 8, zoom: 0.5 })
    vi.advanceTimersByTime(2000)
    expect(viewOf(there)).toEqual({ camera: { x: 7, y: 8, zoom: 0.5 } })
    shown.set(here)
    expect(camera.getSnapshot()).toEqual({ x: 1, y: 2, zoom: 1 })
    store.dispose()
  })

  it('writes at once when the window hides or the store goes, and keeps the view of a deleted canvas', () => {
    const { camera, store, viewOf, memory } = storeOf([canvasOf(here, 0), canvasOf(there, 1)])
    camera.set({ x: 3, y: 3, zoom: 1 })
    store.flush()
    expect(viewOf(here)).toEqual({ camera: { x: 3, y: 3, zoom: 1 } })
    memory.externalWrite([{ type: 'delete-canvas', id: here }])
    camera.set({ x: 4, y: 4, zoom: 1 })
    store.dispose()
    expect(viewOf(here)).toEqual({ camera: { x: 4, y: 4, zoom: 1 } })
    camera.set({ x: 5, y: 5, zoom: 1 })
    vi.advanceTimersByTime(2000)
    expect(viewOf(here)).toEqual({ camera: { x: 4, y: 4, zoom: 1 } })
  })

  it('logs a write the Host refuses and loses only where the canvas was left', async () => {
    const { camera, store, memory } = storeOf([canvasOf(here, 0)])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    memory.failures.push(new Error('no disk'))
    camera.set({ x: 9, y: 9, zoom: 1 })
    store.flush()
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith('canvas: where the canvas was left could not be saved', expect.any(Error)) })
    warn.mockRestore()
    store.dispose()
  })
})
