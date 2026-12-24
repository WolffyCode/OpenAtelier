/** The rows of the page, as the search of the settings and links from other pages find them. */
import type { InheritedItem } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { AppearanceLocaleKey } from './locales.ts'

/** The anchor of each row; one a component can set for itself is named by its item, which other pages link to. */
export const ANCHORS = {
  theme: 'theme', textFont: 'textFontFamily', interfaceSize: 'interfaceFontSize',
} as const

/** One row as it is looked for. */
export interface SearchedRow {
  readonly anchor: string
  /** The row's name and, in the interface language, what can be picked there. */
  readonly names: readonly AppearanceLocaleKey[]
  readonly words: readonly string[]
}

const byItem = (anchor: InheritedItem, name: AppearanceLocaleKey, words: readonly string[]): SearchedRow =>
  ({ anchor, names: [name], words })

/** Every row of the page in its order. */
export const SEARCHED_ROWS: readonly SearchedRow[] = [
  { anchor: ANCHORS.theme, names: ['theme', 'theme.dark', 'theme.light'], words: ['theme', 'dark', 'light'] },
  { anchor: ANCHORS.textFont, names: ['textFont'], words: ['font'] },
  { anchor: ANCHORS.interfaceSize, names: ['interfaceSize'], words: ['size'] },
  byItem('textFontSize', 'textSize', ['size']),
  byItem('codeTheme', 'codeTheme', ['theme', 'color']),
  byItem('codeFontFamily', 'codeFont', ['font']),
  byItem('codeFontSize', 'codeSize', ['size']),
  byItem('codeLineNumbers', 'lineNumbers', ['line number']),
  byItem('codeWrap', 'wrap', ['wrap']),
]
