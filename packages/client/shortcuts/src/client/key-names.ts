/**
 * Keycaps written as words, in each language the client speaks: the space bar is 「空格」 in Chinese, as macOS menus
 * write it in each language. Keys with a symbol (⌫ ⌦ ↑ +) or a short name everyone reads (Esc, Tab) are not here.
 * @module
 */
import type { SpokenKeyNames } from '../binding.ts'

/** The locale namespace of the keycap words. */
export const KEY_NAMES_NAMESPACE = 'shortcuts-keys' as const

/** The keys written as words, by the physical code their dictionary entry is keyed by. */
export const SPOKEN_KEYS = ['Space'] as const
/** A key written as a word. */
export type SpokenKey = (typeof SPOKEN_KEYS)[number]

/** The keycap words, per language. */
export const keyNameDictionaries = {
  zh: { Space: '空格' },
  en: { Space: 'Space' },
  ja: { Space: 'スペース' },
  es: { Space: 'Espacio' },
  fr: { Space: 'Espace' },
  de: { Space: 'Leertaste' },
  ru: { Space: 'Пробел' },
  pt: { Space: 'Espaço' },
} satisfies Record<string, Record<SpokenKey, string>>

/**
 * The keycap words in the language shown now.
 * @param translate - the keycap namespace's translate function.
 * @returns the words by physical code.
 */
export function spokenKeyNames(translate: (key: SpokenKey) => string): SpokenKeyNames {
  return Object.fromEntries(SPOKEN_KEYS.map(code => [code, translate(code)]))
}
