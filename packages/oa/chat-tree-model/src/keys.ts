/** Keyboard behavior outside the view's text and menu controls. */
import type { Command, TreeKey, TreeSnapshot, TreeKeyInput } from './types.ts'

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
  if (input.primary && snapshot.focus && !input.shift) {
    const key = snapshot.focus
    const code = input.key.toLowerCase()
    if (input.alt) {
      if (code === 'g') return { type: 'invoke', key, action: 'rename' }
      if (code === 'u') return { type: 'toggleRead', key }
      if (code === 'a') return { type: 'invoke', key, action: 'archive' }
    } else {
      if (code === '.') return { type: 'invoke', key, action: 'stop' }
      if (code === 'backspace') return { type: 'invoke', key, action: 'archive' }
    }
  }
  if (input.primary || input.alt) return undefined
  if (input.scope === 'tree' || input.scope === 'row') {
    if (!input.shift && Object.hasOwn(arrows, input.key)) {
      return { type: 'move', direction: arrows[input.key as keyof typeof arrows] }
    }
    const key = snapshot.focus
    if (!key) return undefined
    if (input.key === 'Enter' || (input.key === ' ' && !input.shift)) {
      return { type: 'invoke', key, action: input.shift ? 'openNew' : 'open' }
    }
    if ((input.shift && input.key === 'F10') || input.key === 'ContextMenu') return { type: 'menu', key }
  }
  return undefined
}
