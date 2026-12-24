/** Reads what a source has, whatever kind of source it is. @module */
import { MARKET_KINDS, type MarketFailure, type MarketKind } from '../types.ts'
import { failureOf, MarketError } from './failures.ts'
import type { Repositories } from './git.ts'
import type { ListedItem, Listing } from './listing.ts'
import type { Pictures } from './pictures.ts'
import { registryPage, type RegistryOptions } from './registry.ts'
import { listRepository, type RepositoryListing } from './repository-listing.ts'

const OF_REPOSITORY = ['plugin', 'skill'] as const satisfies readonly MarketKind[]
const NOTHING: RepositoryListing = { items: [], renames: {} }

/** What is read. */
export interface SourceAddress {
  readonly url: string
  readonly kinds: readonly MarketKind[]
}

/** What was read. */
export interface ReadSource {
  readonly listing: Listing
  /** The wanted kinds it does not have. */
  readonly missing: readonly MarketKind[]
  /** The kinds it has. */
  readonly found: readonly MarketKind[]
}

/** What the reader works with. */
export interface SourceReaderOptions {
  readonly repositories: Repositories
  readonly pictures: Pictures
  readonly stallTimeoutMs: number
  readonly now: () => number
}

type Part<T> = { readonly value: T } | { readonly failure: MarketError }

async function attempt<T>(work: Promise<T>): Promise<Part<T>> {
  try {
    return { value: await work }
  } catch (error) {
    return { failure: failureOf(error) }
  }
}

/** Failures that say what is there, not that nothing could be asked. */
const IS_ANSWER: ReadonlySet<MarketFailure> = new Set(['not-found', 'unusable', 'unknown'])

/** Reads repositories and registries. */
export class SourceReader {
  /** @param options - what it works with. */
  constructor(private readonly options: SourceReaderOptions) {}

  /** @param url - a registry. @param signal - ends the asking. @returns how to ask it. */
  registry(url: string, signal: AbortSignal): RegistryOptions {
    return { url, signal, stallTimeoutMs: this.options.stallTimeoutMs }
  }

  /**
   * Read a source.
   * @param source - its address and what is wanted.
   * @param before - what it had; a repository still at that commit is not fetched again.
   * @param signal - ends the reading.
   * @returns what it has.
   * @throws a {@link MarketError} when it could not be asked, or has nothing at all.
   */
  async read({ url, kinds }: SourceAddress, before: Listing | undefined, signal: AbortSignal): Promise<ReadSource> {
    const wantsRepository = OF_REPOSITORY.some(kind => kinds.includes(kind))
    const [repository, registry] = await Promise.all([
      wantsRepository ? attempt(this.repository(url, before, signal)) : { value: { ...NOTHING, commit: undefined } },
      kinds.includes('mcp') ? attempt(registryPage(this.registry(url, signal), '')) : { value: { items: [] as ListedItem[] } },
    ])
    signal.throwIfAborted()
    const failures = [repository, registry].flatMap(part => ('failure' in part ? [part.failure] : []))
    const unanswered = failures.find(({ failure }) => !IS_ANSWER.has(failure))
    if (unanswered !== undefined) throw unanswered
    const { items, renames, commit } = 'value' in repository ? repository.value : { ...NOTHING, commit: undefined }
    const all = [...items, ...'value' in registry ? registry.value.items : []]
    const found = [...OF_REPOSITORY, 'mcp' as const].filter(kind => all.some(item => item.kind === kind))
    if (found.length === 0) throw failures[0] ?? new MarketError('unusable', `${url} has no skills, MCP servers or plugins`)
    return {
      found, missing: kinds.filter(kind => !found.includes(kind)),
      listing: {
        formatVersion: 1, url, kinds: [...kinds], readAt: this.options.now(), renames,
        items: all.filter(({ kind }) => kinds.includes(kind)),
        isPart: kinds.includes('mcp'), ...commit === undefined ? {} : { commit },
      },
    }
  }

  /**
   * Look for the kinds nobody asked for at an address that has none of the wanted ones, such as a repository taken for a
   * registry.
   * @param source - its address and what was wanted.
   * @param error - why it could not be read.
   * @param signal - ends the looking.
   * @returns the kinds it has; none when it did not answer at all.
   */
  async others({ url, kinds }: SourceAddress, error: unknown, signal: AbortSignal): Promise<readonly MarketKind[]> {
    const unwanted = MARKET_KINDS.filter(kind => !kinds.includes(kind))
    if (unwanted.length === 0 || !IS_ANSWER.has(failureOf(error).failure)) return []
    const read = await attempt(this.read({ url, kinds: unwanted }, undefined, signal))
    return 'value' in read ? read.value.found : []
  }

  private async repository(url: string, before: Listing | undefined, signal: AbortSignal): Promise<RepositoryListing & { commit: string }> {
    const { repositories, pictures } = this.options
    const commit = await repositories.head(url, undefined, signal)
    if (before?.commit === commit) return { items: before.items.filter(({ kind }) => kind !== 'mcp'), renames: before.renames, commit }
    return repositories.open(url, commit, { signal }, async (snapshot) => {
      const listing = await listRepository(url, snapshot, OF_REPOSITORY)
      const icons = listing.items.flatMap(({ icon }) => (icon?.kind === 'file' ? [icon.content] : []))
      for (const [oid, picture] of await snapshot.read(icons)) await pictures.keep(oid, picture)
      return { ...listing, commit }
    })
  }
}
