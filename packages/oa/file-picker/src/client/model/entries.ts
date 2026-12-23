/**
 * An item of a folder as the picker knows it, and the order items are shown in.
 * @module
 */
import type { WorkspaceDirectoryEntry } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { PickFilter, PickMode } from '../../contract.ts'
import { extensionOf } from './names.ts'
import { pathIn } from './paths.ts'

/** One item. */
export interface PickerEntry {
  readonly name: string
  readonly path: string
  /** What it is; a link counts as what it leads to, and a Mac application as one thing nobody goes into. */
  readonly kind: 'folder' | 'file' | 'application' | 'broken'
  readonly isLink: boolean
  readonly isHidden: boolean
  readonly size?: number
  readonly modifiedMs?: number
}

/** What items are ordered by. */
export type OrderKey = 'name' | 'modified' | 'size' | 'kind'

/** An order; folders come first in every one. */
export interface PickerOrder {
  readonly by: OrderKey
  readonly isReversed: boolean
}

const APPLICATION = /\.app$/iu
// Digits by their value, and upper and lower case together.
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function kindOf({ name, type, link }: WorkspaceDirectoryEntry): PickerEntry['kind'] {
  if (type === 'other' || link?.isLoop === true) return 'broken'
  if (type === 'file') return 'file'
  return APPLICATION.test(name) ? 'application' : 'folder'
}

/**
 * Take an item from a listing.
 * @param folder - the folder listed.
 * @param entry - what the Host tells of it.
 * @returns the item.
 */
export function entryIn(folder: string, entry: WorkspaceDirectoryEntry): PickerEntry {
  const { name, link, size, modifiedMs } = entry
  return {
    name, path: pathIn(folder, name), kind: kindOf(entry), isLink: link !== undefined, isHidden: name.startsWith('.'),
    ...size === undefined ? {} : { size }, ...modifiedMs === undefined ? {} : { modifiedMs },
  }
}

/** What is not known goes last whichever way the order runs. */
function compareNumbers(first: number | undefined, second: number | undefined, sign: number): number {
  if (first === undefined || second === undefined) return Number(first === undefined) - Number(second === undefined)
  return (first - second) * sign
}

function compareKeys(first: PickerEntry, second: PickerEntry, { by, isReversed }: PickerOrder): number {
  const sign = isReversed ? -1 : 1
  switch (by) {
    case 'name': return names.compare(first.name, second.name) * sign
    case 'modified': return compareNumbers(first.modifiedMs, second.modifiedMs, sign)
    case 'size': return compareNumbers(first.size, second.size, sign)
    case 'kind': return names.compare(extensionOf(first.name), extensionOf(second.name)) * sign
  }
}

/**
 * Put items in order.
 * @param entries - the items.
 * @param order - the order.
 * @returns them, folders first; those alike by name.
 */
export function inOrder(entries: readonly PickerEntry[], order: PickerOrder): readonly PickerEntry[] {
  return entries.toSorted((first, second) =>
    Number(second.kind === 'folder') - Number(first.kind === 'folder')
    || compareKeys(first, second, order)
    || names.compare(first.name, second.name))
}

/** Which items this pick is about. */
export interface PickRules {
  readonly mode: PickMode
  /** The types chosen; undefined for all files. */
  readonly filter: PickFilter | undefined
}

function isOfType(name: string, filter: PickFilter | undefined): boolean {
  if (filter === undefined) return true
  const extension = extensionOf(name)
  return filter.extensions.some(each => each.replace(/^\./u, '').toLowerCase() === extension)
}

/** Why an item cannot be selected. */
export type Refusal = 'broken' | 'folders-only' | 'other-type'

/**
 * Whether an item can be selected.
 * @param entry - the item.
 * @param rules - what is picked.
 * @returns why not; undefined when it can be. A folder always can: it is picked, or gone into.
 */
export function refusalOf(entry: PickerEntry, { mode, filter }: PickRules): Refusal | undefined {
  if (entry.kind === 'broken') return 'broken'
  if (entry.kind === 'folder') return undefined
  if (mode === 'directory') return 'folders-only'
  return isOfType(entry.name, filter) ? undefined : 'other-type'
}
