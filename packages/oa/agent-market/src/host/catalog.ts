/** The sources and what each had when it was last read, kept on disk so that it is there without a network. @module */
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { MarketFailure, MarketSource } from '../types.ts'
import { failureOf } from './failures.ts'
import { type ListedItem, type Listing, listingFile } from './listing.ts'
import type { SourceReader } from './source-reader.ts'
import type { SourceStore, StoredSource } from './source-store.ts'

/** A source the application comes with. */
export interface UsualSource {
  readonly id: string
  readonly name: LocalizedText
  readonly url: string
  readonly kinds: StoredSource['kinds']
}

/** What the catalog works with. */
export interface CatalogOptions {
  readonly store: SourceStore
  readonly usual: readonly UsualSource[]
  readonly reader: SourceReader
  /** A private directory for the listings. */
  readonly root: string
  readonly changed: () => void
  readonly log: (message: string, error: unknown) => void
}

/** What is known of a source while the Host runs. */
interface Known {
  listing?: Listing
  failure?: MarketFailure
  edition: number
  reading?: Promise<void>
}

/** @param sources - those the application comes with. @returns them as they are until the user changes something. */
export function untouched(sources: readonly UsualSource[]): StoredSource[] {
  return sources.map(({ id, url, kinds }) => ({ id, url, kinds: [...kinds], isOn: true }))
}

function isOf(listing: Listing, { url, kinds }: StoredSource): boolean {
  return listing.url === url && kinds.length === listing.kinds.length && kinds.every(kind => listing.kinds.includes(kind))
}

/** Owns the listings. */
export class Catalog {
  private readonly known = new Map<string, Known>()

  /** @param options - what it works with. */
  constructor(private readonly options: CatalogOptions) {}

  /** Take what was read before the Host started. */
  async open(): Promise<void> {
    await mkdir(this.options.root, { recursive: true, mode: 0o700 })
    await Promise.all(this.options.store.sources.map(async (source) => {
      const listing = await this.kept(source)
      this.known.set(source.id, { edition: 0, ...listing === undefined ? {} : { listing } })
    }))
  }

  /** @returns the sources in the user's order, as windows see them. */
  sources(): MarketSource[] {
    const { store, usual } = this.options
    return store.sources.map(({ id, url, kinds, isOn, name }): MarketSource => {
      const original = usual.find(source => source.id === id)
      const { listing, failure, edition = 0 } = this.known.get(id) ?? {}
      const isOut = failure !== undefined
      const known = isOut ? 'kept' as const : 'fresh' as const
      const unknown = isOut ? 'none' as const : 'loading' as const
      return {
        id, url, kinds, isOn, edition, name: name ?? original?.name ?? url, state: listing === undefined ? unknown : known,
        ...original === undefined ? {} : { originalUrl: original.url }, ...isOut ? { failure } : {},
        ...listing === undefined ? {} : { readAt: listing.readAt },
        ...listing === undefined || listing.isPart ? {} : { count: listing.items.length },
      }
    })
  }

  /** @returns the application's sources the user removed. */
  removed(): UsualSource[] {
    return this.options.usual.filter(({ id }) => !this.options.store.sources.some(source => source.id === id))
  }

  /** @param id - a source. @returns it as it is stored. */
  source(id: string): StoredSource | undefined {
    return this.options.store.sources.find(source => source.id === id)
  }

  /** @param id - a source. @returns what it had. */
  listing(id: string): Listing | undefined {
    return this.known.get(id)?.listing
  }

  /** @param id - a source. @returns whether it answered when it was last asked. */
  isFresh(id: string): boolean {
    const known = this.known.get(id)
    return known?.listing !== undefined && known.failure === undefined
  }

  /** @param sourceId - a source. @param id - an item. @returns the item. */
  item(sourceId: string, id: string): ListedItem | undefined {
    return this.listing(sourceId)?.items.find(item => item.id === id)
  }

  /**
   * Read the sources that are on.
   * @param isDue - tells from when a listing is whether it is read again.
   * @param signal - ends the reading.
   */
  async refresh(isDue: (readAt: number) => boolean, signal: AbortSignal): Promise<void> {
    const due = this.options.store.sources.filter(({ id, isOn }) => {
      const { listing, failure } = this.known.get(id) ?? {}
      return isOn && (listing === undefined || failure !== undefined || isDue(listing.readAt))
    })
    await Promise.all(due.map(source => this.read(source, signal)))
  }

  /** Take a listing that was just read. @param id - the source. @param listing - what it has. */
  async take(id: string, listing: Listing): Promise<void> {
    const { edition = 0 } = this.known.get(id) ?? {}
    this.known.set(id, { listing, edition: edition + 1 })
    this.options.changed()
    await writeFileAtomic(this.fileOf(id), JSON.stringify(listing), { mode: 0o600 })
  }

  /** Forget what a source had. @param id - the source. */
  async forget(id: string): Promise<void> {
    this.known.delete(id)
    await rm(this.fileOf(id), { force: true })
  }

  private read(source: StoredSource, signal: AbortSignal): Promise<void> {
    const known = this.known.get(source.id) ?? { edition: 0 }
    this.known.set(source.id, known)
    known.reading ??= this.readNow(source, signal).finally(() => { delete known.reading })
    return known.reading
  }

  private async readNow(source: StoredSource, signal: AbortSignal): Promise<void> {
    const { reader, changed, log } = this.options
    const isStillThere = (): boolean => this.source(source.id)?.url === source.url
    try {
      const { listing } = await reader.read(source, this.listing(source.id), signal)
      if (isStillThere()) await this.take(source.id, listing)
    } catch (error) {
      if (signal.aborted || !isStillThere()) return
      const { failure } = failureOf(error)
      log(`${source.url} could not be read`, error)
      this.known.set(source.id, { ...this.known.get(source.id), edition: this.known.get(source.id)?.edition ?? 0, failure })
      changed()
    }
  }

  private async kept(source: StoredSource): Promise<Listing | undefined> {
    const text = await readFile(this.fileOf(source.id), 'utf8').catch(() => undefined)
    if (text === undefined) return undefined
    try {
      const listing = listingFile.parse(JSON.parse(text))
      return isOf(listing, source) ? listing : undefined
    } catch (error) {
      // It is read from the source again.
      this.options.log(`The kept listing of ${source.url} cannot be used`, error)
      return undefined
    }
  }

  private fileOf(id: string): string {
    return join(this.options.root, `${id}.json`)
  }
}
