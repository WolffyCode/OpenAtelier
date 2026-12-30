/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/input-modality.ts. */

let isPointer = false

window.addEventListener('pointerdown', () => { isPointer = true }, true)
window.addEventListener('keydown', () => { isPointer = false }, true)

/** Whether a pointer was used after the last key. */
export function isPointerLast() { return isPointer }
