/**
 * What the mouse and the trackpad do on the canvas while keys are held (画布交互规格 1-01, 1-04), for the list of
 * shortcuts to name. The gestures themselves are the canvas stage's; none can be changed, and none takes a key from a
 * command.
 * @module
 */
import type { ShortcutCommandId, ShortcutFixedCommand, Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'

/** The copy of the gestures. */
export interface PointerGestureCopy {
  readonly pan: () => string
  readonly zoom: () => string
  readonly contextMenu: () => string
  readonly drag: () => string
  readonly scroll: () => string
  readonly click: () => string
}

/**
 * The gestures, to be registered with the shortcut service.
 * @param shortcuts - the service, for the platform and its names of the held keys.
 * @param copy - what each does and how the mouse moves.
 * @returns the rows; the click that stands for a right click is macOS's.
 */
export function pointerGestures(
  shortcuts: Pick<Shortcuts, 'platform' | 'describeBinding'>, copy: PointerGestureCopy,
): readonly ShortcutFixedCommand[] {
  // The last keycap is the key itself, which a gesture has none of.
  const canvasChord = shortcuts.describeBinding({ code: 'KeyA', modifiers: ['primary', 'shift'] }).keys.slice(0, -1)
  const gesture = (
    id: string, order: number, label: () => string, keys: readonly string[], motion: () => string,
  ): ShortcutFixedCommand => ({
    id: id as ShortcutCommandId, label, keys, motion, bindings: [], group: 'application', place: { group: 'pointer', order },
  })
  const onCanvas = [
    gesture('canvas.gesture.pan', 10, copy.pan, canvasChord, copy.drag),
    gesture('canvas.gesture.zoom', 20, copy.zoom, canvasChord, copy.scroll),
  ]
  if (shortcuts.platform !== 'macos') return onCanvas
  return [...onCanvas, gesture('canvas.gesture.contextMenu', 30, copy.contextMenu, ['⌃'], copy.click)]
}
