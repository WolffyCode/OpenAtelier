/** The ⌘ hints show on the shell's bar the first 3 times of each kind on a device, and never again (spec 1-03, 1-04). */
import { describe, expect, it, vi } from 'vitest'
import type { ToastRequest } from '@openatelier/shell/client/contract'
import { GestureHints, HINT_LIMIT, HINT_SHOWN_MS } from '../src/client/gesture-hints.ts'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

function toastsSeen() {
  const shown: ToastRequest[] = []
  return { shown, toasts: { show: (request: ToastRequest) => { shown.push(request); return { dismiss: () => {}, nudge: () => {} } } } }
}

const copyKey = (key: string) => key

describe('gesture hints', () => {
  it('shows each kind the first 3 times, counted apart and kept for the next start', () => {
    const storage = memoryStorage()
    const { shown, toasts } = toastsSeen()
    const hints = new GestureHints(storage, toasts, copyKey)
    for (let offered = 0; offered <= HINT_LIMIT; offered += 1) hints.offer('wheel-blank')
    expect(shown).toHaveLength(HINT_LIMIT)
    expect(shown[0]).toEqual({
      kind: 'hint', icon: 'lock', text: 'hint.wheelBlank', detail: 'hint.wheelBlankDetail', ms: HINT_SHOWN_MS,
    })
    hints.offer('drag-blank')
    expect(shown.at(-1)?.text).toBe('hint.dragBlank')
    const nextStart = new GestureHints(storage, toasts, copyKey)
    nextStart.offer('wheel-blank')
    expect(shown).toHaveLength(HINT_LIMIT + 1)
  })

  it('still shows a hint when the count cannot be saved', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { shown, toasts } = toastsSeen()
    const hints = new GestureHints({ getItem: () => null, setItem: () => { throw new Error('full') } }, toasts, copyKey)
    hints.offer('drag-blank')
    expect(shown[0]?.detail).toBe('hint.dragBlankDetail')
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
