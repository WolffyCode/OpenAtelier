// @vitest-environment jsdom
/** Keyboard navigation and pointer focus use distinct tooltip and ring policies. */
import { afterEach, describe, expect, it } from 'vitest'
import { FOCUS_FROM_POINTER_ATTRIBUTE, INPUT_MODALITY, INPUT_MODALITY_ATTRIBUTE, pointerModality } from '../src/client/input-modality.ts'

const press = (key: string, init: KeyboardEventInit = {}): void => {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, ...init }))
}
const click = (): void => { window.dispatchEvent(new Event('pointerdown')) }
const published = (): string | null => document.documentElement.getAttribute(INPUT_MODALITY_ATTRIBUTE)
const button = (): HTMLButtonElement => {
  const element = document.createElement('button')
  document.body.append(element)
  return element
}

afterEach(() => {
  document.body.replaceChildren()
  press('Tab')
  document.documentElement.removeAttribute(INPUT_MODALITY_ATTRIBUTE)
})

describe('input modality', () => {
  it('returns tooltips to the keyboard on any key', () => {
    for (const key of ['Shift', 'Escape', 'a', 'Enter', 'Tab']) {
      click()
      expect(pointerModality()).toBe(true)
      press(key)
      expect(pointerModality()).toBe(false)
    }
  })

  it('keeps a pointer focused control silent through keys that do not navigate', () => {
    click()
    for (const key of ['Shift', 'Escape', 'a', 'Control', 'Meta', 'Enter', ' ']) press(key)
    expect(published()).toBe(INPUT_MODALITY.pointer)
  })

  it('returns the ring to the keyboard on focus-navigation keys', () => {
    for (const key of ['Tab', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowDown', 'ArrowLeft']) {
      click()
      press(key)
      expect(published()).toBe(INPUT_MODALITY.keyboard)
    }
  })

  it.each(['Enter', ' ', 'Escape'])('returns the ring when %s moves focus to another control', (key) => {
    const anchor = button()
    const destination = button()
    click()
    anchor.focus()
    press(key)
    expect(published()).toBe(INPUT_MODALITY.pointer)
    destination.focus()
    expect(document.activeElement).toBe(destination)
    expect(published()).toBe(INPUT_MODALITY.keyboard)
  })

  it('keeps keyboard modality when a navigation key moves focus', () => {
    click()
    button().focus()
    press('Tab')
    button().focus()
    expect(published()).toBe(INPUT_MODALITY.keyboard)
  })

  it('keeps pointer focus silent when no key precedes the focus change', () => {
    click()
    button().focus()
    expect(published()).toBe(INPUT_MODALITY.pointer)
  })

  it('does not treat refocusing the same control after Shift as navigation', () => {
    const target = button()
    click()
    target.focus()
    press('Shift')
    target.blur()
    target.focus()
    expect(published()).toBe(INPUT_MODALITY.pointer)
  })

  it('does not carry a pending key across a window blur', () => {
    click()
    button().focus()
    press('Meta')
    window.dispatchEvent(new Event('blur'))
    button().focus()
    expect(published()).toBe(INPUT_MODALITY.pointer)
  })

  it('does not interpret input-method navigation as focus navigation', () => {
    click()
    press('ArrowDown', { isComposing: true })
    expect(published()).toBe(INPUT_MODALITY.pointer)
    button().focus()
    expect(published()).toBe(INPUT_MODALITY.pointer)
  })
})

describe('the focused element a pointer owns', () => {
  const isMarked = (element: Element): boolean => element.hasAttribute(FOCUS_FROM_POINTER_ATTRIBUTE)
  const markedElements = (): Element[] => [...document.querySelectorAll(`[${FOCUS_FROM_POINTER_ATTRIBUTE}]`)]

  it('marks the control a pointer focuses, and only it', () => {
    const pressed = button()
    button()
    click()
    pressed.focus()
    expect(markedElements()).toEqual([pressed])
  })

  it('takes the mark off the moment the keyboard takes over, before focus moves', () => {
    const pressed = button()
    click()
    pressed.focus()
    press('Tab')
    expect(published()).toBe(INPUT_MODALITY.keyboard)
    expect(markedElements()).toEqual([])
  })

  it('moves the mark with focus while the pointer still owns it', () => {
    const first = button()
    const second = button()
    click()
    first.focus()
    second.focus()
    expect(markedElements()).toEqual([second])
  })

  it('marks the host of a shadow root focus is in, as far as the ring styles reach (body\'s descendants, not into shadow roots)', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const inner = document.createElement('button')
    host.attachShadow({ mode: 'open' }).append(inner)
    click()
    inner.focus()
    expect(isMarked(host)).toBe(true)
    expect(isMarked(inner)).toBe(false)
  })

  it('marks nothing while focus rests on the body', () => {
    click()
    document.body.focus()
    expect(markedElements()).toEqual([])
  })
})
