/** Keyboard hints beneath the composer. */
import type { Shortcuts, ShortcutBinding } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Hint } from '@openatelier/chat-composer-model'

/** Write a composer action with the primary modifier of the device running the window. */
export function formatHint(key: Hint['parts'][number]['key'], text: string, shortcuts: Pick<Shortcuts, 'platform' | 'describeBinding'>): string {
  if (!key) return text
  const modifiers: ShortcutBinding['modifiers'][number][] = []
  if (key.ctrl) modifiers.push('primary')
  if (key.shift) modifiers.push('shift')
  const { keys } = shortcuts.describeBinding({ code: key.key, modifiers })
  return keys.join(shortcuts.platform === 'linux' ? '+' : '') + ' ' + text
}
