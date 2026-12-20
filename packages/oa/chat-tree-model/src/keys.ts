/** Keyboard behavior outside the view's text and menu controls. */
import type { Action, Command, TreeKey, TreeSnapshot, TreeKeyInput } from './types.ts'

const treeKeys = [
  { code: 'Enter', shift: false, primary: false, action: 'open', label: '↩' },
  { code: 'Enter', shift: true, primary: false, action: 'openNew', label: '⇧↩' },
  { code: 'Period', shift: false, primary: true, action: 'stop', label: '⌘.' },
  { code: 'Backspace', shift: false, primary: true, action: 'archive', label: '⌘⌫' },
  { code: 'F10', shift: true, primary: false, action: 'menu', label: '⇧F10' },
] as const

/** Get the menu legend for a tree-owned key.
 * @param action - Command offered at this row.
 * @returns The fixed key, or undefined for bindings owned by the shortcut service.
 */
export function treeKeyLabel(action: Action): string | undefined {
  const want = action === 'stopArchive' ? 'archive' : action
  return treeKeys.find(entry => entry.action === want)?.label
}

const arrows = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const

/** Resolve the active layer without intercepting text composition.
 * @param input Keystroke and focus layer.
 * @param snapshot Current tree state.
 * @returns A command, a menu request, or undefined to delegate.
 */
export function resolveTreeKey(input: TreeKeyInput, snapshot: TreeSnapshot): Command | { type: 'menu'; key: TreeKey } | undefined {
  if (input.composing) return undefined
  if (input.scope === 'edit') {
    if (input.key === 'Enter') return { type: 'confirm' }
    if (input.key === 'Escape') return { type: 'cancel' }
    return undefined
  }
  if (input.key === 'Escape' && (snapshot.search || snapshot.selection || snapshot.archive || snapshot.confirmation)) {
    return { type: 'escape' }
  }
  if (input.scope === 'search') {
    if (input.primary || input.alt || input.control || input.shift) return undefined
    if (input.key === 'ArrowUp' || input.key === 'ArrowDown') return { type: 'move', direction: arrows[input.key] }
    if (input.key === 'Enter' && snapshot.focus) return { type: 'invoke', key: snapshot.focus, action: 'open' }
    return undefined
  }
  const fixed = treeKeys.find(entry => entry.code === (input.code || input.key)
    && entry.shift === input.shift && entry.primary === input.primary && !input.alt && !input.control)
  if (snapshot.selection && (fixed?.action === 'archive' || input.commandId === 'session.archive')) {
    return { type: 'archiveSelection' }
  }
  const key = snapshot.focus
  if (input.commandId === 'session.new') return { type: 'invoke', key: 'tab', action: 'new' }
  if (key) {
    if (input.commandId === 'session.rename') return { type: 'invoke', key, action: 'rename' }
    if (input.commandId === 'session.toggleRead') return { type: 'toggleRead', key }
    if (input.commandId === 'session.archive') return { type: 'invoke', key, action: 'archive' }
    if (fixed?.action === 'menu') return { type: 'menu', key }
    if (fixed) return { type: 'invoke', key, action: fixed.action }
  }
  if (input.primary || input.alt || input.control) return undefined
  if (input.scope === 'tree' || input.scope === 'row') {
    if (!input.shift && Object.hasOwn(arrows, input.key)) {
      return { type: 'move', direction: arrows[input.key as keyof typeof arrows] }
    }
    if (!key) return undefined
    if (input.key === ' ' && !input.shift) return { type: 'invoke', key, action: 'open' }
    if (input.key === 'ContextMenu') return { type: 'menu', key }
  }
  return undefined
}
