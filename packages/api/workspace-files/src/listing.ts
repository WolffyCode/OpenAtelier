/**
 * One directory's listing, page by page: the names are read at once, and each page looks only at its own entries, so
 * that the first page of a directory of a hundred thousand is there before the rest is ordered.
 */
import { setImmediate as nextTurn } from 'node:timers/promises'
import type { FileSystem, FsEntryFacts, FsScannedEntry, FsTarget } from '@deepseek-ai/dsh-fs'
import { entryOrder } from './order.ts'
import type { WorkspaceDirectoryEntry, WorkspaceDirectoryOrder } from './types.ts'

/** The first page fills any window; the later ones are larger, as nobody waits for them. */
export const FIRST_PAGE_ENTRIES = 200
/** Entries of every later page. */
export const NEXT_PAGE_ENTRIES = 1000
/** How much is ordered before others on the Host have a turn. */
const ORDER_SLICE = 4096

type Compare<Item> = (first: Item, second: Item) => number

/** One page of a directory, before it is given its path. */
export interface ListedPage {
  readonly entries: readonly WorkspaceDirectoryEntry[]
  readonly total: number
  readonly isLast: boolean
}

function placeIn<Item>(ordered: readonly Item[], item: Item, compare: Compare<Item>): number {
  let low = 0
  let high = ordered.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (compare(item, ordered[middle] as Item) < 0) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * The first few of a list in order, without ordering the rest.
 * @param items - the list.
 * @param count - how many.
 * @param compare - the order.
 * @returns what `toSorted(compare).slice(0, count)` gives.
 */
export function firstInOrder<Item>(items: readonly Item[], count: number, compare: Compare<Item>): Item[] {
  const first: Item[] = []
  for (const item of items) {
    const last = first.at(-1)
    const isBehindAll = last === undefined || compare(item, last) >= 0
    if (first.length >= count && isBehindAll) continue
    first.splice(placeIn(first, item, compare), 0, item)
    if (first.length > count) first.pop()
  }
  return first
}

function merge<Item>(left: readonly Item[], right: readonly Item[], compare: Compare<Item>): Item[] {
  const merged: Item[] = []
  let leftAt = 0
  let rightAt = 0
  while (leftAt < left.length && rightAt < right.length) {
    const isRightFirst = compare(right[rightAt] as Item, left[leftAt] as Item) < 0
    merged.push((isRightFirst ? right[rightAt] : left[leftAt]) as Item)
    if (isRightFirst) rightAt += 1
    else leftAt += 1
  }
  return merged.concat(left.slice(leftAt), right.slice(rightAt))
}

/**
 * Order a list, giving others on the Host a turn between slices.
 * @param items - the list.
 * @param compare - the order.
 * @param signal - ends the work.
 * @returns what `toSorted(compare)` gives.
 */
export async function orderInSlices<Item>(items: readonly Item[], compare: Compare<Item>, signal: AbortSignal): Promise<Item[]> {
  let runs: Item[][] = []
  for (let start = 0; start < items.length; start += ORDER_SLICE) {
    runs.push(items.slice(start, start + ORDER_SLICE).toSorted(compare))
    await nextTurn(undefined, { signal })
  }
  while (runs.length > 1) {
    const next: Item[][] = []
    for (let at = 0; at < runs.length; at += 2) {
      next.push(merge(runs[at] ?? [], runs[at + 1] ?? [], compare))
      await nextTurn(undefined, { signal })
    }
    runs = next
  }
  return runs[0] ?? []
}

function wireEntry({ name, type, size, modifiedMs, link, isReadOnly, onlyDirectories }: FsEntryFacts): WorkspaceDirectoryEntry {
  return {
    name,
    type,
    ...size === undefined ? {} : { size },
    ...modifiedMs === undefined ? {} : { modifiedMs },
    ...link === undefined ? {} : { link },
    ...isReadOnly === undefined ? {} : { isReadOnly },
    ...onlyDirectories === undefined ? {} : { onlyDirectories },
  }
}

/** The directory's entries with what ordering them takes. */
async function orderable(
  fs: FileSystem, directory: FsTarget, order: WorkspaceDirectoryOrder, signal: AbortSignal,
): Promise<readonly (FsScannedEntry | FsEntryFacts)[]> {
  const scanned = await fs.scanDir(directory, signal)
  return order.by === 'modified' ? fs.describeEntries(directory, scanned.map(entry => entry.name), signal) : scanned
}

/**
 * List a directory.
 * @param fs - the filesystem it is in.
 * @param directory - the resolved directory.
 * @param order - the order of the pages.
 * @param signal - ends the listing.
 * @returns the pages in order, at least one. An entry that went after the names were read is left out of its page.
 */
export async function* listInPages(
  fs: FileSystem, directory: FsTarget, order: WorkspaceDirectoryOrder, signal: AbortSignal,
): AsyncIterable<ListedPage> {
  const compare = entryOrder(order)
  const entries = await orderable(fs, directory, order, signal)
  const total = entries.length
  const pageOf = async (page: readonly FsScannedEntry[], isLast: boolean): Promise<ListedPage> => {
    const facts = await fs.describeEntries(directory, page.map(entry => entry.name), signal)
    return { entries: facts.map(wireEntry), total, isLast }
  }
  yield await pageOf(firstInOrder(entries, FIRST_PAGE_ENTRIES, compare), total <= FIRST_PAGE_ENTRIES)
  if (total <= FIRST_PAGE_ENTRIES) return
  const ordered = await orderInSlices(entries, compare, signal)
  for (let start = FIRST_PAGE_ENTRIES; start < total; start += NEXT_PAGE_ENTRIES) {
    const end = start + NEXT_PAGE_ENTRIES
    yield await pageOf(ordered.slice(start, end), end >= total)
  }
}
