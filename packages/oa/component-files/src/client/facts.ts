/**
 * How the facts of a file are written: sizes and times as the Finder writes them.
 * @module
 */
import type { FilesTranslate } from './menu.ts'

/** The Finder counts in thousands. */
const STEP = 1000
const UNITS = ['KB', 'MB', 'GB', 'TB'] as const

/**
 * Write a size.
 * @param bytes - the size.
 * @param t - the dictionary.
 * @returns such as `1.2 MB (1,234,567 bytes)`.
 */
export function sizeText(bytes: number, t: FilesTranslate): string {
  const exact = t('about.bytes', { count: bytes.toLocaleString('en-US') })
  if (bytes < STEP) return exact
  let value = bytes / STEP
  let unit = 0
  while (value >= STEP && unit < UNITS.length - 1) {
    value /= STEP
    unit += 1
  }
  const short = value.toLocaleString('en-US', { maximumFractionDigits: unit === 0 ? 0 : 1 })
  return t('about.size', { size: `${short} ${UNITS[unit] ?? ''}`, exact })
}

/**
 * Write a time.
 * @param ms - since 1970.
 * @returns such as `2026-12-21 14:40:12`, the same in every language.
 */
export function timeText(ms: number): string {
  const time = new Date(ms)
  const two = (value: number): string => String(value).padStart(2, '0')
  const day = [time.getFullYear(), two(time.getMonth() + 1), two(time.getDate())].join('-')
  return `${day} ${[time.getHours(), time.getMinutes(), time.getSeconds()].map(two).join(':')}`
}

/**
 * Write what kind of file a name says it is.
 * @param name - the file's name.
 * @param t - the dictionary.
 * @returns such as `TS file`.
 */
export function kindText(name: string, t: FilesTranslate): string {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? t('about.file') : t('about.fileOf', { extension: name.slice(dot + 1).toUpperCase() })
}
