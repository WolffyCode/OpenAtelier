/**
 * An item as it is written for people: its kind, size and date, and what the picker says for a moment.
 * @module
 */
import type { Place } from '../../types.ts'
import type { PickerLocaleKey } from '../locales.ts'
import type { PickerEntry } from '../model/entries.ts'
import { extensionOf } from '../model/names.ts'
import { nameOf } from '../model/paths.ts'
import type { PickerNotice } from '../model/picker.ts'

/** The picker's dictionary, bound. */
export type PickerTranslate = (key: PickerLocaleKey, params?: Readonly<Record<string, string>>) => string

const IMAGES: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg', 'bmp', 'tiff', 'ico'])
const KINDS: Readonly<Record<string, PickerLocaleKey>> = {
  zip: 'kind.archive', gz: 'kind.archive', tgz: 'kind.archive', rar: 'kind.archive', '7z': 'kind.archive', xz: 'kind.archive', tar: 'kind.archive',
  dmg: 'kind.diskImage', iso: 'kind.diskImage', txt: 'kind.text', log: 'kind.text',
}
/** What a file is called whose extension says little by itself; the same in every language. */
const NAMED_KINDS: Readonly<Record<string, string>> = {
  md: 'Markdown', ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', py: 'Python', rs: 'Rust', sh: 'Shell',
}
const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const
const SIZE_STEP = 1024
const DAY_MS = 86_400_000

function language(): string | undefined {
  return document.documentElement.lang || undefined
}

function fileKind(name: string, t: PickerTranslate): string {
  const extension = extensionOf(name)
  if (extension === '') return t('kind.file')
  const known = KINDS[extension]
  if (known !== undefined) return t(known)
  if (IMAGES.has(extension)) return t('kind.image', { extension: extension.toUpperCase() })
  return NAMED_KINDS[extension] ?? t('kind.of', { extension: extension.toUpperCase() })
}

/**
 * What an item is.
 * @param entry - the item.
 * @param t - the dictionary.
 * @returns its kind; for a link that of what it leads to.
 */
export function kindText({ kind, name, isLink }: Pick<PickerEntry, 'kind' | 'name' | 'isLink'>, t: PickerTranslate): string {
  if (kind === 'broken') return t('kind.broken')
  const own = kind === 'file' ? fileKind(name, t) : t(`kind.${kind}`)
  return isLink ? t('kind.link', { kind: own }) : own
}

/**
 * How large a file is.
 * @param entry - the item.
 * @param t - the dictionary.
 * @returns its size; a dash for a folder.
 */
export function sizeText({ kind, size }: Pick<PickerEntry, 'kind' | 'size'>, t: PickerTranslate): string {
  if (size === undefined || kind !== 'file') return t('none')
  let [value, unit] = [size, 0]
  while (value >= SIZE_STEP && unit < SIZE_UNITS.length - 1) [value, unit] = [value / SIZE_STEP, unit + 1]
  return `${value.toLocaleString(language(), { maximumFractionDigits: unit === 0 ? 0 : 1 })} ${SIZE_UNITS[unit] ?? ''}`
}

/**
 * When an item was changed.
 * @param modifiedMs - the time, if it is known.
 * @param now - the time now.
 * @param t - the dictionary.
 * @returns the time for today and yesterday, the date before.
 */
export function dateText(modifiedMs: number | undefined, now: number, t: PickerTranslate): string {
  if (modifiedMs === undefined) return t('none')
  const modified = new Date(modifiedMs)
  const isOn = (day: number): boolean => new Date(day).toDateString() === modified.toDateString()
  const time = modified.toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  if (isOn(now)) return t('date.today', { time })
  if (isOn(now - DAY_MS)) return t('date.yesterday', { time })
  return modified.toLocaleDateString(language(), { year: 'numeric', month: 'numeric', day: 'numeric' })
}

/** @param count - a number. @returns it with its digits grouped. */
export function countText(count: number): string {
  return count.toLocaleString(language())
}

/**
 * What a place is called.
 * @param place - the place.
 * @param t - the dictionary.
 * @returns the system's name for it, or the picker's where the system gives none.
 */
export function placeText({ label, kind, path }: Place, t: PickerTranslate): string {
  if (label !== '') return label
  return kind === 'desktop' || kind === 'documents' || kind === 'downloads' ? t(`place.${kind}`) : nameOf(path)
}

/**
 * What the picker says.
 * @param notice - what happened.
 * @param filter - the name of the file type chosen.
 * @param t - the dictionary.
 * @returns the words.
 */
export function noticeText(notice: PickerNotice, filter: string, t: PickerTranslate): string {
  switch (notice.type) {
    case 'done': return t(`said.${notice.what}`, { name: notice.name })
    case 'counted': return t(`said.${notice.what}`, { count: countText(notice.count) })
    case 'name': return t(`name.${notice.problem}`)
    case 'failed': return t(`failed.${notice.reason}`, { name: notice.name })
    case 'path-not-found': return t('path.notFound', { path: notice.path })
    case 'path-not-copied': return t('said.pathNotCopied')
    case 'refused': return notice.row.refusal === undefined
      ? t('refused.closed', { name: notice.row.entry.name })
      : t(`refused.${notice.row.refusal}`, { filter })
  }
}
