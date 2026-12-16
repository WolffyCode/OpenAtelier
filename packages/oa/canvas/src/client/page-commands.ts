/**
 * How the canvas answers ⌘W and ⌘R once the right Sidebar asks it first (G6, 0310 §4.4). It only decides; the
 * shortcut service runs the action once per key press or menu command, and the action checks again that its target
 * is still the focused tab, so a key held down closes one tab.
 * @module
 */
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { ComponentId } from '../types.ts'
import type { FocusTarget } from './canvas-model.ts'

/** What the shortcut service gets back. */
export type PageCommandResolution = ReturnType<ShortcutCommand['resolve']>

/** The part of the canvas a page command reads and acts on. */
export interface PageCommandTarget {
  readonly focused: { getSnapshot(): FocusTarget | undefined }
  isShown(focus: FocusTarget): boolean
  isClosing(focus: FocusTarget): boolean
  close(target: ComponentId): Promise<boolean>
}

/** Localized reasons for a consumed command. */
export interface PageCommandReasons {
  readonly noFocus: () => string
  readonly closing: () => string
  readonly noRefresh: () => string
}

/**
 * Decide a page command against the focused tab.
 * @param command - `close` (⌘W) or `refresh` (⌘R).
 * @param canvas - the canvas state.
 * @param reasons - why a command is consumed.
 * @returns handled with a deferred close, or blocked; never pass, so the window never closes from the canvas.
 */
export function resolvePageCommand(command: 'close' | 'refresh', canvas: PageCommandTarget, reasons: PageCommandReasons): PageCommandResolution {
  // 1a binds no component to refresh.
  if (command === 'refresh') return { status: 'blocked', reason: reasons.noRefresh() }
  const focus = canvas.focused.getSnapshot()
  // A focus on a tab its card no longer shows (another window selected or closed it) is no focus.
  if (focus === undefined || !canvas.isShown(focus)) return { status: 'blocked', reason: reasons.noFocus() }
  if (canvas.isClosing(focus)) return { status: 'blocked', reason: reasons.closing() }
  return {
    status: 'handled',
    run: () => {
      // By the time the action runs another window may have hidden or closed the tab; the Host refuses a closed one.
      const isStillFocused = canvas.focused.getSnapshot()?.componentId === focus.componentId
      if (!isStillFocused || !canvas.isShown(focus)) return
      canvas.close(focus.componentId).catch((error: unknown) => { console.error('canvas: closing the focused tab failed', error) })
    },
  }
}
