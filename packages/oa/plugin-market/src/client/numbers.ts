/** Counts, sizes and dates as the pages write them. @module */

/** Between a figure and a Chinese character stands a space. */
function spaced(text: string): string {
  return text.replace(/(\d)(\p{Script=Han})/gu, '$1 $2').replace(/(\p{Script=Han})(\d)/gu, '$1 $2')
}

/** From here on a count is written short. */
const SHORT_FROM = 10_000

/** @param count - a count. @param language - the interface language. @returns it in full. */
export function wholeCount(count: number, language: string): string {
  return new Intl.NumberFormat(language).format(count)
}

/** @param count - a count. @param language - the interface language. @returns it, short from ten thousand on. */
export function shortCount(count: number, language: string): string {
  if (count < SHORT_FROM) return wholeCount(count, language)
  return spaced(new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(count))
}

/**
 * A day as it is said in the user's own time zone.
 * @param moment - ISO 8601.
 * @param language - the interface language.
 * @param now - the current moment.
 * @returns month and day, with the year when it is another one.
 */
export function shortDate(moment: string, language: string, now = new Date()): string {
  const date = new Date(moment)
  const isThisYear = date.getFullYear() === now.getFullYear()
  return spaced(new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', ...isThisYear ? {} : { year: 'numeric' } }).format(date))
}

const KILOBYTE = 1000
const MEGABYTE = KILOBYTE * KILOBYTE

/** @param bytes - a size. @param language - the interface language. @returns it in KB or MB. */
export function fileSize(bytes: number, language: string): string {
  const isLarge = bytes >= MEGABYTE
  const amount = isLarge ? bytes / MEGABYTE : Math.max(1, bytes / KILOBYTE)
  const figure = new Intl.NumberFormat(language, { maximumFractionDigits: isLarge ? 1 : 0 }).format(amount)
  return `${figure} ${isLarge ? 'MB' : 'KB'}`
}
