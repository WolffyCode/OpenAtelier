/** The ⌘ hints show the first 3 times of each kind on a device, and never again (spec 1-03, 1-04). */
import { describe, expect, it, vi } from 'vitest'
import { GestureHints, HINT_LIMIT } from '../src/client/gesture-hints.ts'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('gesture hints', () => {
  it('shows each kind the first 3 times, counted apart and kept for the next start', () => {
    const storage = memoryStorage()
    const hints = new GestureHints(storage)
    for (let shown = 1; shown <= HINT_LIMIT; shown += 1) {
      hints.offer('wheel-blank')
      expect(hints.shown.getSnapshot()).toEqual({ kind: 'wheel-blank', seq: shown })
      hints.hide()
    }
    hints.offer('wheel-blank')
    expect(hints.shown.getSnapshot()).toBeUndefined()
    hints.offer('drag-blank')
    expect(hints.shown.getSnapshot()?.kind).toBe('drag-blank')
    const nextStart = new GestureHints(storage)
    nextStart.offer('wheel-blank')
    expect(nextStart.shown.getSnapshot()).toBeUndefined()
  })

  it('still shows a hint when the count cannot be saved', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const hints = new GestureHints({ getItem: () => null, setItem: () => { throw new Error('full') } })
    hints.offer('drag-blank')
    expect(hints.shown.getSnapshot()?.kind).toBe('drag-blank')
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
