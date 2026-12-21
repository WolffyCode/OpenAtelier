/**
 * The keys every program has for its files (画布交互规格 6.4), as a tree takes them while the keyboard is in it. They are
 * not among the shortcuts a user can change: a browser keeps them, and an editable field needs them for its words.
 * @module
 */

/** What such a key asks for. Pasting is no key's: the browser gives a `paste` with the files in it. */
export type EditingKey = 'cut' | 'copy' | 'move-here' | 'undo' | 'redo' | 'trash'

/** What a menu shows for them. */
export const KEYCAPS: Readonly<Record<EditingKey | 'paste', string>> = {
  'cut': '⌘X', 'copy': '⌘C', 'paste': '⌘V', 'move-here': '⌥⌘V', 'undo': '⌘Z', 'redo': '⇧⌘Z', 'trash': '⌘⌫',
}

/** The parts of a keyboard event that are read. */
export type EditingKeyEvent = Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

const PLAIN_KEYS: Readonly<Partial<Record<string, EditingKey>>> = {
  KeyX: 'cut', KeyC: 'copy', KeyZ: 'undo', Backspace: 'trash',
}

/**
 * What a key asks for.
 * @param event - the key and its modifiers.
 * @returns what it asks for; undefined for any other key.
 */
export function editingKey({ code, metaKey, ctrlKey, altKey, shiftKey }: EditingKeyEvent): EditingKey | undefined {
  if (!metaKey || ctrlKey) return undefined
  if (altKey) return code === 'KeyV' && !shiftKey ? 'move-here' : undefined
  if (shiftKey) return code === 'KeyZ' ? 'redo' : undefined
  return PLAIN_KEYS[code]
}
