// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { BAR_BUTTON_IDS } from '../src/contract.ts'
import { DEFAULT_BAR_LAYOUT, type BarLayout, type DeviceStorage } from '../src/client/bar-layout.ts'
import { BarVisibilityStore, isOverBar, peekEdgeAt, shownLayout } from '../src/client/bar-visibility.ts'

const { sessions, search, settings } = BAR_BUTTON_IDS
const STORAGE_KEY = 'openatelier.shell.bars-hidden'
const WINDOW = { width: 1440, height: 900 }
const EMPTY = { start: [], end: [] }
/** Buttons on every edge, so each one can peek. */
const EVERYWHERE: BarLayout = {
  top: { start: [search], end: [] }, left: { start: [sessions], end: [] }, right: { start: [], end: [settings] },
  bottom: { start: ['plugin.timer'], end: [] },
}

function memoryStorage(initial?: string): DeviceStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>(initial === undefined ? [] : [[STORAGE_KEY, initial]])
  return {
    items,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value) },
    removeItem: (key) => { items.delete(key) },
  }
}

describe('hiding all the bars', () => {
  it('hides and shows them, keeps it on the device and tells its listeners', () => {
    const storage = memoryStorage()
    const store = new BarVisibilityStore(storage)
    const listener = vi.fn()
    store.subscribe(listener)
    expect(store.getSnapshot()).toEqual({ isHidden: false, peeking: undefined })
    store.toggleHidden()
    expect(store.getSnapshot()).toEqual({ isHidden: true, peeking: undefined })
    expect(storage.items.get(STORAGE_KEY)).toBe('hidden')
    // A restart starts hidden.
    expect(new BarVisibilityStore(storage).getSnapshot().isHidden).toBe(true)
    store.toggleHidden()
    expect(storage.items.has(STORAGE_KEY)).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('lets one edge peek only while hidden, and puts it away only from that edge', () => {
    const store = new BarVisibilityStore(memoryStorage())
    store.peek('left')
    expect(store.getSnapshot().peeking).toBeUndefined()
    store.toggleHidden()
    store.peek('left')
    expect(store.getSnapshot()).toEqual({ isHidden: true, peeking: 'left' })
    store.unpeek('right')
    expect(store.getSnapshot().peeking).toBe('left')
    store.unpeek('left')
    expect(store.getSnapshot()).toEqual({ isHidden: true, peeking: undefined })
    // Showing the bars forgets the peek.
    store.peek('bottom')
    store.toggleHidden()
    expect(store.getSnapshot()).toEqual({ isHidden: false, peeking: undefined })
  })

  it('still hides when the device refuses to keep it, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => { warn.mockRestore() })
    const refusing: DeviceStorage = {
      getItem: () => { throw new Error('off') },
      setItem: () => { throw new Error('full') },
      removeItem: () => { throw new Error('off') },
    }
    const store = new BarVisibilityStore(refusing)
    store.toggleHidden()
    expect(store.getSnapshot().isHidden).toBe(true)
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('what shows while the bars are hidden', () => {
  it('draws everything while shown, nothing while hidden, and only the peeking bar', () => {
    expect(shownLayout(EVERYWHERE, { isHidden: false, peeking: undefined })).toBe(EVERYWHERE)
    expect(shownLayout(EVERYWHERE, { isHidden: true, peeking: undefined }))
      .toEqual({ top: EMPTY, left: EMPTY, right: EMPTY, bottom: EMPTY })
    expect(shownLayout(EVERYWHERE, { isHidden: true, peeking: 'left' }))
      .toEqual({ top: EMPTY, left: EVERYWHERE.left, right: EMPTY, bottom: EMPTY })
  })

  it('peeks the top row anywhere in it, the other edges within 6 pixels, and only edges with buttons', () => {
    expect(peekEdgeAt({ x: 700, y: 40 }, WINDOW, EVERYWHERE)).toBe('top')
    expect(peekEdgeAt({ x: 6, y: 400 }, WINDOW, EVERYWHERE)).toBe('left')
    expect(peekEdgeAt({ x: 7, y: 400 }, WINDOW, EVERYWHERE)).toBeUndefined()
    expect(peekEdgeAt({ x: 1434, y: 400 }, WINDOW, EVERYWHERE)).toBe('right')
    expect(peekEdgeAt({ x: 700, y: 894 }, WINDOW, EVERYWHERE)).toBe('bottom')
    expect(peekEdgeAt({ x: 700, y: 400 }, WINDOW, EVERYWHERE)).toBeUndefined()
    expect(peekEdgeAt({ x: 2, y: 400 }, WINDOW, DEFAULT_BAR_LAYOUT)).toBeUndefined()
    expect(peekEdgeAt({ x: 700, y: 20 }, WINDOW, { ...EVERYWHERE, top: EMPTY })).toBeUndefined()
  })

  it('keeps a peeking bar while the pointer is on it', () => {
    expect(isOverBar('left', { x: 44, y: 400 }, WINDOW)).toBe(true)
    expect(isOverBar('left', { x: 45, y: 400 }, WINDOW)).toBe(false)
    expect(isOverBar('left', { x: 20, y: 30 }, WINDOW)).toBe(false)
    expect(isOverBar('right', { x: 1396, y: 400 }, WINDOW)).toBe(true)
    expect(isOverBar('bottom', { x: 700, y: 864 }, WINDOW)).toBe(true)
    expect(isOverBar('top', { x: 700, y: 41 }, WINDOW)).toBe(false)
  })
})
