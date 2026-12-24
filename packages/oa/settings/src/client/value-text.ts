/** How the value of an appearance setting reads in a sentence. */
import { CODE_THEMES } from '@deepseek-ai/dsh-util-code-language'
import type { InheritedItem, InheritedValues } from '@deepseek-ai/dsh-client-ui-theme/client'
import { fontNames } from './fonts.ts'

/** The words for values that are not names or numbers. */
export interface ValueWords {
  readonly builtInFont: string
  readonly on: string
  readonly off: string
}

/**
 * Name the value of an item.
 * @param item - the item.
 * @param value - its value.
 * @param words - in the interface language.
 * @returns for example `13 px`, `GitHub Dark` or `Menlo`.
 */
export function nameInheritedValue(item: InheritedItem, value: InheritedValues[InheritedItem], words: ValueWords): string {
  if (typeof value === 'boolean') return value ? words.on : words.off
  if (typeof value === 'number') return `${String(value)} px`
  if (item === 'codeTheme') return CODE_THEMES.find(({ id }) => id === value)?.name ?? value
  return fontNames(value).join(', ') || words.builtInFont
}
