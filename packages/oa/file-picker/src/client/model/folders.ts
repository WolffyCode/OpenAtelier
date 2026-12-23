/**
 * The folders a picker has listed: the one it shows, and those beside it (the columns to its left, the folder selected in it,
 * the ones open in the list). Each is read once, for as long as it is wanted.
 * @module
 */
import type { PickerEntry } from './entries.ts'
import { listFailureOf, type HostFiles, type ListFailure } from './host-files.ts'

/** How far a folder is listed. */
export interface Listing {
  /** `partial`: some pages are here, enough to draw. */
  readonly status: 'loading' | 'partial' | 'complete' | 'failed'
  readonly entries: readonly PickerEntry[]
  readonly failure?: ListFailure
}

/** A folder nobody listed yet. */
export const NOT_LISTED: Listing = { status: 'loading', entries: [] }
/** Permissions are asked for this many items at a time. */
const ASKED_AT_ONCE = 500

/** Lists folders and keeps them. */
export class Folders {
  private readonly reads = new Map<string, AbortController>()
  private readonly listings = new Map<string, Listing>()
  private readonly closed = new Set<string>()

  /**
   * @param files - the host's files.
   * @param changed - called after each change of what is listed.
   */
  constructor(private readonly files: HostFiles, private readonly changed: () => void) {}

  /**
   * How far a folder is listed.
   * @param folder - its path.
   * @returns its listing.
   */
  of(folder: string): Listing {
    return this.listings.get(folder) ?? NOT_LISTED
  }

  /**
   * Whether the application may not read an item, as far as it is known.
   * @param path - the item.
   * @returns true for one that is closed to it.
   */
  isClosed(path: string): boolean {
    return this.closed.has(path) || this.of(path).failure === 'no-permission'
  }

  /**
   * Say which folders are wanted: the others are let go, and those not listed yet are read.
   * @param wanted - their paths.
   */
  want(wanted: ReadonlySet<string>): void {
    for (const [folder, read] of this.reads) {
      if (wanted.has(folder)) continue
      read.abort()
      this.reads.delete(folder)
      this.listings.delete(folder)
    }
    for (const folder of wanted) if (!this.reads.has(folder)) void this.read(folder)
  }

  /**
   * List a folder again; what was listed stays until all of it is here.
   * @param folder - its path; one that is not wanted is left alone.
   * @returns once it is listed.
   */
  async refresh(folder: string): Promise<void> {
    const read = this.reads.get(folder)
    if (read === undefined) return
    read.abort()
    await this.read(folder)
  }

  /** Let all go. */
  dispose(): void {
    for (const read of this.reads.values()) read.abort()
    this.reads.clear()
  }

  private async read(folder: string): Promise<void> {
    const read = new AbortController()
    this.reads.set(folder, read)
    const isFirst = this.of(folder).status !== 'complete'
    const entries: PickerEntry[] = []
    try {
      for await (const page of this.files.list(folder, read.signal)) {
        if (read.signal.aborted) return
        entries.push(...page)
        if (isFirst) this.put(folder, { status: 'partial', entries: [...entries] })
      }
      if (read.signal.aborted) return
      this.put(folder, { status: 'complete', entries })
    } catch (error) {
      if (read.signal.aborted) return
      this.put(folder, { status: 'failed', entries: [], failure: listFailureOf(error) })
      return
    }
    await this.askWhatIsClosed(entries, read.signal)
  }

  private put(folder: string, listing: Listing): void {
    this.listings.set(folder, listing)
    this.changed()
  }

  private async askWhatIsClosed(entries: readonly PickerEntry[], signal: AbortSignal): Promise<void> {
    for (let at = 0; at < entries.length; at += ASKED_AT_ONCE) {
      const asked = entries.slice(at, at + ASKED_AT_ONCE).map(entry => entry.path)
      const closed = await this.files.unreadable(asked).catch((error: unknown) => {
        // Only the lock is missing then: a folder that is gone into still says that it is closed.
        console.warn('file picker: permissions are not known', error)
        return undefined
      })
      if (closed === undefined || signal.aborted) return
      const isSame = asked.every(path => this.closed.has(path) === closed.includes(path))
      if (isSame) continue
      for (const path of asked) this.closed.delete(path)
      for (const path of closed) this.closed.add(path)
      this.changed()
    }
  }
}
