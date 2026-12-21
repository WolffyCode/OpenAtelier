/**
 * Chinese text read by the first letters of its pinyin, every reading of a polyphonic character counted, so that "cmm"
 * finds 重命名 and "dl" finds 登录.
 * @module @deepseek-ai/dsh-util-text-search/pinyin
 */
import { polyphonic } from 'pinyin-pro'

/** A run of characters that matched: `[start, end)` in UTF-16 units of the string shown. */
export interface TextRange {
  readonly start: number
  readonly end: number
}

const HAN = /\p{Script=Han}/u
const LETTERS_ONLY = /^[a-z]+$/u

/** At most this many texts keep their first letters worked out, the ones used last. */
export const MAX_CACHED_INITIALS = 2000

const initialsCache = new Map<string, readonly (readonly string[])[]>()

/**
 * Whether a text holds Chinese characters.
 * @param text - the text.
 * @returns true for at least one.
 */
export function holdsChinese(text: string): boolean {
  return HAN.test(text)
}

/**
 * The first letters each character of a text can be read with.
 * @param text - the text.
 * @returns one list per code point; a character that is not Chinese reads as itself.
 */
export function pinyinInitials(text: string): readonly (readonly string[])[] {
  const cached = initialsCache.get(text)
  if (cached !== undefined) {
    // Used again: to the end of the line, so the ones used longest ago go first.
    initialsCache.delete(text)
    initialsCache.set(text, cached)
    return cached
  }
  const readings = polyphonic(text, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'spaced' })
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
 * Where a query of letters runs along a text's pinyin first letters: the first run of characters, Chinese ones among
 * them, each of which can be read starting with the next letter.
 * @param text - the text shown.
 * @param query - lowercase letters.
 * @returns the characters matched, or undefined when it does not run along the text or touches no Chinese.
 */
export function pinyinInitialsRange(text: string, query: string): TextRange | undefined {
  if (!LETTERS_ONLY.test(query) || !HAN.test(text)) return undefined
  const chars = Array.from(text)
  const initials = pinyinInitials(text)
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
