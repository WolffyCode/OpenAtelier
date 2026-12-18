/** The ⌘ hints show on the shell's bar the first 3 times of each kind on a device, and never again (spec 1-03, 1-04). */
import { describe, expect, it, vi } from 'vitest'
import type { ToastRequest } from '@openatelier/shell/client/contract'
import { GESTURE_GAP_MS, GestureHints, HINT_LIMIT, HINT_SHOWN_MS } from '../src/client/gesture-hints.ts'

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
    let time = 0
    const hints = new GestureHints(storage, toasts, copyKey, () => time)
    for (let offered = 0; offered <= HINT_LIMIT; offered += 1) {
      hints.offer('wheel-blank')
      time += GESTURE_GAP_MS
    }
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

  it('shows a hint answering what the user did at once; a passive one waits, uncounted, while another is in sight', () => {
    const storage = memoryStorage()
    const { shown, toasts } = toastsSeen()
    let time = 0
    const hints = new GestureHints(storage, toasts, copyKey, () => time)
    hints.offer('link-always-new')
    time += HINT_SHOWN_MS - 1
    hints.offer('link-lines')
    expect(shown.map(request => request.text)).toEqual(['link.hint.alwaysNew'])
    // Another open by a link answers the user again: it shows, in sight of the first.
    hints.offer('link-always-new')
    hints.offer('drag-blank')
    time += HINT_SHOWN_MS
    hints.offer('link-lines')
    expect(shown.map(request => [request.icon, request.text])).toEqual([
      ['link', 'link.hint.alwaysNew'], ['link', 'link.hint.alwaysNew'], ['lock', 'hint.dragBlank'], ['link', 'link.hint.lines'],
    ])
    expect(storage.getItem('openatelier.canvas.hint.link-lines')).toBe('1')
    expect(storage.getItem('openatelier.canvas.hint.link-always-new')).toBe('2')
  })

  it('counts a gesture once however many events it offers the hint with; a pause starts the next (审查 2.2)', () => {
    const storage = memoryStorage()
    const { shown, toasts } = toastsSeen()
    let time = 0
    const hints = new GestureHints(storage, toasts, copyKey, () => time)
    // One pinch on a canvas that only grows right: forty wheel events 16 ms apart, longer than the hint stays.
    for (let event = 0; event < 40; event += 1) {
      hints.offer('zoom-right')
      time += 16
    }
    expect(shown).toHaveLength(1)
    expect(storage.getItem('openatelier.canvas.hint.zoom-right')).toBe('1')
    time += GESTURE_GAP_MS
    hints.offer('zoom-right')
    expect(storage.getItem('openatelier.canvas.hint.zoom-right')).toBe('2')
    // A pan on a fixed canvas is a pointer move after another: also one time.
    for (let move = 0; move < 30; move += 1) {
      hints.offer('fixed-locked')
      time += 16
    }
    expect(storage.getItem('openatelier.canvas.hint.fixed-locked')).toBe('1')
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
