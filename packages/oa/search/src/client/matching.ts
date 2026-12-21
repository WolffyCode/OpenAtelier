/**
 * How the search panel matches (S12 三): the host does it for every tab, so a provider only hands over candidates.
 * Typed text matches titles, subtitles and extra keys through the client's one text index (fuzzy on names, NFKC,
 * every language); Chinese also matches by the first letters of its pinyin, every reading of a polyphonic character
 * counted, so "cmm" finds 重命名 and "dl" finds 登录. The first letters go into the same index as the text itself, so
 * they rank on the same tiers: "dl" running along 登录 beats the scattered d…l of "Deploy notes". Rows rank by how
 * well they match, then by the order they came in (the provider's most recent first). Where a row matched comes back
 * as ranges to paint in the match colors.
 * @module
 */
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { holdsChinese, pinyinInitials, pinyinInitialsRange, type TextRange } from '@deepseek-ai/dsh-util-text-search/pinyin'
import type { SearchItem } from '../contract.ts'

/** One matched row: the item and where its title and subtitle matched. */
export interface MatchedItem<T extends SearchItem> {
  readonly item: T
  readonly title: readonly TextRange[]
  readonly subtitle: readonly TextRange[]
}

/** A text with many polyphones is indexed under this many first-letter spellings at most, the usual readings first. */
const MAX_INITIAL_SPELLINGS = 8

/**
 * The text spelt in the first letters of its pinyin, once per way its polyphones read, as "xdlbtc" for 修登录被踢出.
 * @param text - a text shown.
 * @returns the spellings; none when the text holds no Chinese.
 */
function initialSpellings(text: string | undefined): readonly string[] {
  if (text === undefined || !holdsChinese(text)) return []
  let spellings = ['']
  for (const letters of pinyinInitials(text)) {
    const choices = letters.length === 0 ? [''] : [...new Set(letters)]
    spellings = spellings.flatMap(spelling => choices.map(letter => spelling + letter)).slice(0, MAX_INITIAL_SPELLINGS)
  }
  return spellings
}

/**
 * Where the words of a query show in a text, as the user sees it: each word's first case-insensitive occurrence, or
 * its pinyin first letters, or else, for a title, which matches fuzzily, its letters in order, so a fuzzy match still
 * shows why it matched.
 * @param text - the text shown.
 * @param query - what was typed.
 * @param how - `'fuzzy'` for a title; `'substring'` for a subtitle, which never matches letter by letter.
 * @returns the ranges, in order and not overlapping.
 */
export function matchedRanges(text: string, query: string, how: 'fuzzy' | 'substring' = 'fuzzy'): readonly TextRange[] {
  const lower = text.toLowerCase()
  const ranges: TextRange[] = []
  for (const word of query.toLowerCase().split(/\s+/u).filter(part => part !== '')) {
    const at = lower.indexOf(word)
    if (at >= 0) {
      ranges.push({ start: at, end: at + word.length })
      continue
    }
    const pinyin = pinyinInitialsRange(text, word)
    if (pinyin !== undefined) {
      ranges.push(pinyin)
      continue
    }
    if (how === 'substring') continue
    let from = 0
    for (const letter of word) {
      const found = lower.indexOf(letter, from)
      if (found < 0) break
      ranges.push({ start: found, end: found + letter.length })
      from = found + letter.length
    }
  }
  return mergeRanges(ranges)
}

function mergeRanges(ranges: readonly TextRange[]): readonly TextRange[] {
  const sorted = ranges.toSorted((left, right) => left.start - right.start)
  const merged: TextRange[] = []
  for (const range of sorted) {
    const last = merged.at(-1)
    if (last !== undefined && range.start <= last.end) merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) }
    else merged.push(range)
  }
  return merged
}

/**
 * Match a tab's candidates against what was typed.
 * @param items - the candidates, most recent first.
 * @param query - what was typed; blank keeps every candidate in its order.
 * @returns the rows that match, best first, with where they matched.
 */
export function matchItems<T extends SearchItem>(items: readonly T[], query: string): readonly MatchedItem<T>[] {
  const typed = query.trim()
  if (typed === '') return items.map(item => ({ item, title: [], subtitle: [] }))
  const keysOf = ({ keys }: T) => {
    const others = [keys.subtitle, ...keys.extra ?? []]
    return {
      fuzzy: [keys.title, ...initialSpellings(keys.title)],
      substring: [...others, ...others.flatMap(initialSpellings)],
    }
  }
  return new TextSearchIndex(items, keysOf).search(typed).map(item => ({
    item,
    title: matchedRanges(item.keys.title, typed),
    subtitle: item.keys.subtitle === undefined ? [] : matchedRanges(item.keys.subtitle, typed, 'substring'),
  }))
}
