/** Menu reservations contributed by the product's shortcut reference integration. */
import type { ShortcutFixedCommand, ShortcutCommandId, Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Describe shared menu actions for display and conflict checking.
 * @param t - shortcut dictionary.
 * @param describeBinding - the keycaps of a binding on this platform (macOS writes Enter ↩).
 * @returns read-only actions and each physical combination they occupy.
 */
export function fixedCommands(t: PropsLocale<'shortcuts'>['t'], describeBinding: Shortcuts['describeBinding']): readonly ShortcutFixedCommand[] {
  const enter = { code: 'Enter', modifiers: [] } as const
  const rows = [
    { id: 'move', keys: ['↑', '↓'], bindings: [{ code: 'ArrowUp', modifiers: [] }, { code: 'ArrowDown', modifiers: [] }], group: 'menus' },
    { id: 'select', keys: describeBinding(enter).keys, bindings: [enter], group: 'menus' },
    { id: 'dismiss', keys: ['Esc'], bindings: [{ code: 'Escape', modifiers: [] }], group: 'menus' },
  ] as const
  return rows.map(row => ({ ...row, id: `fixed.${row.id}` as ShortcutCommandId, label: () => t(row.id) }))
}
