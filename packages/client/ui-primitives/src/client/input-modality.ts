/**
 * Document-wide input tracking shared by tooltips and focus-ring styles.
 * Tooltips follow the last input; rings follow navigation or a key followed by
 * focus on a different control. Modifiers and refocusing alone keep rings silent.
 * Module-level listeners live for the document lifetime; Node imports are inert.
 */

/** Modality values published on the document element. */
export const INPUT_MODALITY = { pointer: 'pointer', keyboard: 'keyboard' } as const

/** Attribute carrying whether focus navigation last owned focus. */
export const INPUT_MODALITY_ATTRIBUTE = 'data-input-modality'

/**
 * Attribute on the focused element while a pointer owns focus, the one element a pointer-silenced ring can be on. The
 * ring styles read it there rather than the document's modality: a rule keyed by the root's attribute that ends in a
 * pseudo-class alone makes the browser restyle the whole document each time the modality flips.
 */
export const FOCUS_FROM_POINTER_ATTRIBUTE = 'data-focus-from-pointer'

const FOCUS_NAVIGATION = new Set(['Tab', 'Home', 'End', 'PageUp', 'PageDown'])

let pointerType: string | null = null
let pointerOwnsFocus = false
let keyFocusOrigin: EventTarget | undefined
// Held weakly: a focused element removed from the page keeps its mark, and nothing here keeps it alive.
let marked: WeakRef<Element> | undefined

/**
 * The element a pointer-silenced ring can be on: the document's focused element, a shadow host or an iframe for focus
 * inside them, as far as the ring styles reach (body's descendants, not into shadow roots or other documents).
 * @returns it, or undefined while focus rests on the body or the root.
 */
function focusedInBody(): Element | undefined {
  const focused = document.activeElement
  if (focused === null || focused === document.body || focused === document.documentElement) return undefined
  return document.body.contains(focused) ? focused : undefined
}

/** Put the mark on the focused element while a pointer owns focus, and nowhere else. */
function markFocus(): void {
  const next = pointerOwnsFocus ? focusedInBody() : undefined
  const previous = marked?.deref()
  if (previous === next) return
  previous?.removeAttribute(FOCUS_FROM_POINTER_ATTRIBUTE)
  next?.setAttribute(FOCUS_FROM_POINTER_ATTRIBUTE, '')
  marked = next === undefined ? undefined : new WeakRef(next)
}

function publish(): void {
  document.documentElement.setAttribute(INPUT_MODALITY_ATTRIBUTE, pointerOwnsFocus ? INPUT_MODALITY.pointer : INPUT_MODALITY.keyboard)
  markFocus()
}

/**
 * Whether the last input came from a pointer, independently of ring visibility.
 * @returns True after pointer input; false after any key.
 */
export function pointerModality(): boolean {
  return pointerType !== null
}

/**
 * Whether the most recent pointer or keyboard input was touch.
 * @returns True after touch input until another pointer or key is used.
 */
export function touchModality(): boolean {
  return pointerType === 'touch'
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (event) => {
    pointerType = event.pointerType
    pointerOwnsFocus = true
    keyFocusOrigin = undefined
    publish()
  }, true)
  window.addEventListener('keydown', (event) => {
    pointerType = null
    if (event.isComposing) {
      keyFocusOrigin = undefined
      return
    }
    // composedPath preserves the real control inside an open shadow root.
    keyFocusOrigin = event.composedPath()[0]
    if (!FOCUS_NAVIGATION.has(event.key) && !event.key.startsWith('Arrow')) return
    pointerOwnsFocus = false
    publish()
  }, true)
  window.addEventListener('focusin', (event) => {
    const isKeyFocus = keyFocusOrigin !== undefined && event.composedPath()[0] !== keyFocusOrigin
    if (isKeyFocus) keyFocusOrigin = undefined
    if (isKeyFocus && pointerOwnsFocus) {
      pointerOwnsFocus = false
      publish()
      return
    }
    // Focus moved under the same modality: the mark goes with it.
    markFocus()
  }, true)
  window.addEventListener('blur', () => { keyFocusOrigin = undefined })
}
