/**
 * Keys as this page reads and writes them: a press of the keyboard, the keycaps of a combination, and what is typed
 * into the search field to find one.
 * @module
 */
import type { ShortcutBinding, ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/client'

type HeldModifier = 'control' | 'alt' | 'shift' | 'meta'

/** One key going down, with the modifiers held then. */
export interface KeyPress {
  readonly code: string
  readonly modifiers: readonly HeldModifier[]
  /** The key is a modifier itself, so the combination is not complete yet. */
  readonly isModifier: boolean
  readonly isRepeat: boolean
}

const MODIFIER_CODE = /^(?:Control|Alt|Shift|Meta)(?:Left|Right)$/

/**
 * The modifiers held during a keyboard event, in the order keycaps are written in.
 * @param event - the event.
 * @returns the modifiers.
 */
export function heldModifiers(event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): readonly HeldModifier[] {
  const isHeld: Readonly<Record<HeldModifier, boolean>> = {
    control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey,
  }
  return (['control', 'alt', 'shift', 'meta'] as const).filter(modifier => isHeld[modifier])
}

/**
 * Read a keydown.
 * @param event - the event.
 * @returns the press.
 */
export function keyPressOf(event: KeyboardEvent): KeyPress {
  return {
    code: event.code, modifiers: heldModifiers(event), isModifier: MODIFIER_CODE.test(event.code), isRepeat: event.repeat,
  }
}

/**
 * Leave out the plus signs Windows writes between the keys of a combination; a plus that is a key stays.
 * @param keys - what the shortcut service writes.
 * @param platform - the device.
 * @returns one entry per key.
 */
export function keycapsOf(keys: readonly string[], platform: ShortcutPlatform): readonly string[] {
  if (platform !== 'windows') return keys
  return keys.filter((key, index) => key !== '+' || index % 2 === 0)
}

/** How the modifiers may be typed: as their symbols or by name. */
const MODIFIER_WORDS: readonly { readonly modifier: HeldModifier; readonly words: RegExp }[] = [
  { modifier: 'meta', words: /⌘|\b(?:cmd|command|meta|win)\b/g },
  { modifier: 'shift', words: /⇧|\bshift\b/g },
  { modifier: 'alt', words: /⌥|\b(?:opt|option|alt)\b/g },
  { modifier: 'control', words: /⌃|\b(?:ctrl|control)\b/g },
]

/** A combination typed into the search field, whole or in part. */
export interface TypedKeys {
  readonly modifiers: readonly HeldModifier[]
  /** The key after the modifiers, in lower case; empty while only modifiers are typed. */
  readonly key: string
}

/**
 * Read typed text as a combination: `⇧⌘D`, `cmd d` and `Ctrl+Shift+D` alike.
 * @param text - what is typed.
 * @returns the combination; undefined when no modifier is in it, as with an ordinary name.
 */
export function typedKeysOf(text: string): TypedKeys | undefined {
  let rest = text.toLowerCase()
  const modifiers = MODIFIER_WORDS.filter(({ words }) => {
    const without = rest.replace(words, ' ')
    const isTyped = without !== rest
    rest = without
    return isTyped
  }).map(({ modifier }) => modifier)
  if (modifiers.length === 0) return undefined
  const compact = rest.replaceAll(/\s/g, '')
  // A plus with something after it joins two keys; the last one is the key itself.
  return { modifiers, key: compact.replaceAll(/\+(?=.)/g, '') }
}

/**
 * Whether a combination has every typed modifier and the typed key.
 * @param binding - the combination a command has.
 * @param keycap - what is written on its key.
 * @param typed - what is typed.
 * @returns whether it matches.
 */
export function matchesTyped(binding: Pick<ShortcutBinding, 'modifiers' | 'code'>, keycap: string, typed: TypedKeys): boolean {
  const hasModifiers = typed.modifiers.every(modifier => binding.modifiers.includes(modifier))
  if (!hasModifiers || typed.key === '') return hasModifiers
  if (keycap.toLowerCase() === typed.key) return true
  // Keys written as symbols are found by name too; one letter is that letter's key only.
  return typed.key.length > 1 && binding.code.toLowerCase().replace(/^arrow/, '').startsWith(typed.key)
}
