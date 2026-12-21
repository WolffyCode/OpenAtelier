/**
 * The orders a directory's entries can be shown in, the same on the Host, which pages a listing in the order asked for,
 * and in the Client, which keeps what it has listed in order when the order changes.
 * @module @deepseek-ai/dsh-api-workspace-files/order
 */
import type { WorkspaceDirectoryOrder } from './types.ts'

/** What an entry is ordered by. */
export interface OrderableEntry {
  readonly name: string
  readonly type: 'file' | 'directory' | 'other'
  /** Only read when ordering by it. */
  readonly modifiedMs?: number | undefined
}

/** Negative when the first goes before the second; never 0 for two entries of one directory. */
export type CompareEntries = (first: OrderableEntry, second: OrderableEntry) => number

/** Names in order, directories first: what a listing without an order of its own is shown in. */
export const DEFAULT_DIRECTORY_ORDER: WorkspaceDirectoryOrder = {
  by: 'name', isReversed: false, directoriesFirst: true, letterCase: 'mixed',
}

// One order whatever language the browser and the Host run in: Chinese by pinyin, digits by their value.
const names = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
const BEGINS_UPPER = /^\p{Lu}/u
const BEGINS_LOWER = /^\p{Ll}/u

function extensionOf({ name, type }: OrderableEntry): string {
  const dot = name.lastIndexOf('.')
  return type === 'directory' || dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

function compareNames(first: string, second: string): number {
  const byLanguage = names.compare(first, second)
  if (byLanguage !== 0) return byLanguage
  return first < second ? -1 : 1
}

/** Names that begin with no letter of either case stay before both groups. */
function caseGroup(name: string, letterCase: 'upper' | 'lower'): number {
  const [firstGroup, secondGroup] = letterCase === 'upper' ? [BEGINS_UPPER, BEGINS_LOWER] : [BEGINS_LOWER, BEGINS_UPPER]
  if (firstGroup.test(name)) return 1
  return secondGroup.test(name) ? 2 : 0
}

function compareKeys(first: OrderableEntry, second: OrderableEntry, by: WorkspaceDirectoryOrder['by']): number {
  switch (by) {
    case 'name': return 0
    case 'type': return names.compare(extensionOf(first), extensionOf(second))
    // The newest first, as desktop file managers do.
    case 'modified': return (second.modifiedMs ?? 0) - (first.modifiedMs ?? 0)
  }
}

/**
 * The comparison for an order. Directories kept first stay first when the order is reversed.
 * @param order - the order asked for.
 * @returns the comparison; entries equal by their key are ordered by name.
 */
export function entryOrder(order: WorkspaceDirectoryOrder): CompareEntries {
  const { by, isReversed, directoriesFirst, letterCase } = order
  const direction = isReversed ? -1 : 1
  return (first, second) => {
    const isFirstDirectory = first.type === 'directory'
    if (directoriesFirst && isFirstDirectory !== (second.type === 'directory')) return isFirstDirectory ? -1 : 1
    const byKey = compareKeys(first, second, by)
    if (byKey !== 0) return direction * byKey
    const byCase = letterCase === 'mixed' ? 0 : caseGroup(first.name, letterCase) - caseGroup(second.name, letterCase)
    return direction * (byCase === 0 ? compareNames(first.name, second.name) : byCase)
  }
}
