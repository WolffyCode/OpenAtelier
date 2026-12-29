/**
 * Chinese text read by the first letters of its pinyin, every reading of a polyphonic character counted, so that "cmm"
 * finds 重命名 and "dl" finds 登录.
 * Adapted from the V2 multilingual search utility under MIT. See NOTICE.
 */
import { polyphonic } from 'pinyin-pro'

/** A run of characters that matched: `[start, end)` in UTF-16 units of the string shown. */
export interface TextRange {
  readonly start: number
  readonly end: number
}

const HAN = /\p{Script=Han}/u
const LETTERS_ONLY = /^[a-z]+$/u
/** No Chinese character has a lower code, in the first unit or the only one. */
const FIRST_HAN_CODE = 0x2E80

/** How a character can be read. */
interface Reading {
  readonly initials: readonly string[]
  readonly isChinese: boolean
}

/** A character reads the same in every text, and there are only so many of them. */
const readings = new Map<string, Reading>()

/**
 * Whether a text holds Chinese characters.
 * @param text - the text.
 * @returns true for at least one.
 */
export function holdsChinese(text: string): boolean {
  return HAN.test(text)
}

function readingOf(char: string): Reading {
  const known = readings.get(char)
  if (known !== undefined) return known
  const isChinese = HAN.test(char)
  const [letters = []] = isChinese ? polyphonic(char, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'spaced' }) : [[char]]
  const reading = { initials: letters.map(letter => letter.toLowerCase()), isChinese }
  readings.set(char, reading)
  return reading
}

/**
 * The first letters one character can be read with.
 * @param char - one code point.
 * @returns none for a character that is not Chinese.
 */
export function chineseInitials(char: string): readonly string[] {
  if ((char.codePointAt(0) ?? 0) < FIRST_HAN_CODE) return []
  const { initials, isChinese } = readingOf(char)
  return isChinese ? initials : []
}

/**
 * The first letters each character of a text can be read with.
 * @param text - the text.
 * @returns one list per code point; a character that is not Chinese reads as itself.
 */
export function pinyinInitials(text: string): readonly (readonly string[])[] {
  return Array.from(text, char => readingOf(char).initials)
}

/**
 * Where a query of letters runs along a text's pinyin first letters: the first run of characters, Chinese ones among
 * them, each of which can be read starting with the next letter.
 * @param text - the text shown.
 * @param query - lowercase letters.
 * @returns the characters matched, or undefined when it does not run along the text or touches no Chinese.
 */
export function pinyinInitialsRange(text: string, query: string): TextRange | undefined {
  // Most texts end here, and hundreds of thousands of names are asked about for every letter typed.
  if (!mayHoldChinese(text) || !LETTERS_ONLY.test(query)) return undefined
  const chars = Array.from(text)
  for (let start = 0; start + query.length <= chars.length; start += 1) {
    if (!isRunAt(chars, start, query)) continue
    const unitStart = chars.slice(0, start).join('').length
    const unitEnd = unitStart + chars.slice(start, start + query.length).join('').length
    return { start: unitStart, end: unitEnd }
  }
  return undefined
}

function mayHoldChinese(text: string): boolean {
  for (let at = 0; at < text.length; at += 1) if (text.charCodeAt(at) >= FIRST_HAN_CODE) return true
  return false
}

function isRunAt(chars: readonly string[], start: number, query: string): boolean {
  let touchesChinese = false
  for (let offset = 0; offset < query.length; offset += 1) {
    const { initials, isChinese } = readingOf(chars[start + offset] ?? '')
    if (!initials.includes(query.charAt(offset))) return false
    touchesChinese ||= isChinese
  }
  return touchesChinese
}
