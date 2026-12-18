// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { DeviceStorage } from '../src/client/bar-layout.ts'
import { BarVisibilityStore } from '../src/client/bar-visibility.ts'

const STORAGE_KEY = 'openatelier.shell.bars-hidden'

function memoryStorage(initial?: string): DeviceStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>(initial === undefined ? [] : [[STORAGE_KEY, initial]])
  return {
    items,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value) },
    removeItem: (key) => { items.delete(key) },
  }
}

describe('hiding the bars', () => {
  it('hides and shows them, keeps it on the device and tells its listeners', () => {
    const storage = memoryStorage()
    const store = new BarVisibilityStore(storage)
    const listener = vi.fn()
    store.subscribe(listener)
    expect(store.getSnapshot()).toEqual({ isHidden: false })
    store.toggleHidden()
    expect(store.getSnapshot()).toEqual({ isHidden: true })
    expect(storage.items.get(STORAGE_KEY)).toBe('hidden')
    // A restart starts hidden.
    expect(new BarVisibilityStore(storage).getSnapshot().isHidden).toBe(true)
    store.toggleHidden()
    expect(storage.items.has(STORAGE_KEY)).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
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
