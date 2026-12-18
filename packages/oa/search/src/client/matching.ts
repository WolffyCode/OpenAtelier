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
import { polyphonic } from 'pinyin-pro'
import type { SearchItem } from '../contract.ts'

/** A run of characters that matched: `[start, end)` in UTF-16 units of the string shown. */
export interface MatchRange {
  readonly start: number
  readonly end: number
}

/** One matched row: the item and where its title and subtitle matched. */
export interface MatchedItem<T extends SearchItem> {
  readonly item: T
  readonly title: readonly MatchRange[]
  readonly subtitle: readonly MatchRange[]
}

const HAN = /\p{Script=Han}/u
const LETTERS_ONLY = /^[a-z]+$/u

/** A text with many polyphones is indexed under this many first-letter spellings at most, the usual readings first. */
const MAX_INITIAL_SPELLINGS = 8

/**
 * At most this many texts keep their first letters worked out, the ones used last; the 「文字」 tab's subtitles are lines
 * of files, so without a bound the cache grew for as long as the window stayed open (审查 6.1).
 */
export const MAX_CACHED_INITIALS = 2000

/** The first letters each character of a text can be read with; a character that is not Chinese reads as itself. */
const initialsCache = new Map<string, readonly (readonly string[])[]>()

function initialsOf(text: string): readonly (readonly string[])[] {
  const cached = initialsCache.get(text)
  if (cached !== undefined) {
    // Used again: to the end of the line, so the ones used longest ago go first.
    initialsCache.delete(text)
    initialsCache.set(text, cached)
    return cached
  }
  const readings = polyphonic(text, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'spaced' })
  // pinyin-pro gives one entry per character; a character outside Chinese gives itself.
  // pinyin-pro reports one entry per code point, so the text is walked by code points too.
  const initials = Array.from(text).map((char, index) => HAN.test(char)
    ? (readings[index] ?? []).map(letter => letter.toLowerCase())
    : [char.toLowerCase()])
  initialsCache.set(text, initials)
  const [oldest] = initialsCache.keys()
  if (initialsCache.size > MAX_CACHED_INITIALS && oldest !== undefined) initialsCache.delete(oldest)
  return initials
}

/**
 * The text spelt in the first letters of its pinyin, once per way its polyphones read, as "xdlbtc" for 修登录被踢出.
 * @param text - a text shown.
 * @returns the spellings; none when the text holds no Chinese.
 */
function initialSpellings(text: string | undefined): readonly string[] {
  if (text === undefined || !HAN.test(text)) return []
  let spellings = ['']
  for (const letters of initialsOf(text)) {
    const choices = letters.length === 0 ? [''] : [...new Set(letters)]
    spellings = spellings.flatMap(spelling => choices.map(letter => spelling + letter)).slice(0, MAX_INITIAL_SPELLINGS)
  }
  return spellings
}

/**
 * Where a query of letters runs along a text's pinyin first letters: the first run of characters, Chinese ones among
 * them, each of which can be read starting with the next letter.
 * @param text - the text shown.
 * @param query - lowercase letters.
 * @returns the characters matched, or undefined when it does not run along the text or touches no Chinese.
 */
export function pinyinInitialsRange(text: string, query: string): MatchRange | undefined {
  if (!LETTERS_ONLY.test(query) || !HAN.test(text)) return undefined
  const chars = Array.from(text)
  const initials = initialsOf(text)
  for (let start = 0; start + query.length <= chars.length; start += 1) {
    let isRun = true
    let touchesChinese = false
    for (let offset = 0; offset < query.length; offset += 1) {
      const char = chars[start + offset] ?? ''
      if (!(initials[start + offset] ?? []).includes(query[offset] ?? '')) {
        isRun = false
        break
      }
      if (HAN.test(char)) touchesChinese = true
    }
    if (isRun && touchesChinese) {
      const unitStart = chars.slice(0, start).join('').length
      const unitEnd = unitStart + chars.slice(start, start + query.length).join('').length
      return { start: unitStart, end: unitEnd }
    }
  }
  return undefined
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
export function matchedRanges(text: string, query: string, how: 'fuzzy' | 'substring' = 'fuzzy'): readonly MatchRange[] {
  const lower = text.toLowerCase()
  const ranges: MatchRange[] = []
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

function mergeRanges(ranges: readonly MatchRange[]): readonly MatchRange[] {
  const sorted = ranges.toSorted((left, right) => left.start - right.start)
  const merged: MatchRange[] = []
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
