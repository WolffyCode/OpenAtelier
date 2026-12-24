/**
 * The lists plugins come from: OpenAtelier's own, whose signature makes its plugins official, and those the user added,
 * whose plugins are all personal.
 * @module
 */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { AddedList, AddListResult, PluginOrigin } from '../types.ts'
import { ListFeed, type ListFeedOptions } from './list-feed.ts'
import type { ListedPlugin } from './list-file.ts'
import { sha256 } from './signature.ts'

/** Packages under this scope are OpenAtelier's own, whether its list is at hand or not. */
const RESERVED_SCOPE = '@openatelier/'

/** A plugin and the list it is in. */
export interface Offer {
  readonly plugin: ListedPlugin
  readonly origin: Exclude<PluginOrigin, 'folder'>
  /** The address of the list. */
  readonly list: string
  readonly listName: string
}

/** What the lists are made from. */
export interface ListsOptions extends Omit<ListFeedOptions, 'url' | 'path' | 'keys'> {
  readonly folder: string
  /** OpenAtelier's list and the keys it is signed with. */
  readonly official: { readonly url: string; readonly keys: readonly string[] }
}

function wordsOf(text: LocalizedText): readonly string[] {
  return (typeof text === 'string' ? [text] : Object.values(text)).map(word => word.trim().toLowerCase())
}

/** All lists. */
export class Lists {
  readonly official: ListFeed
  private added: readonly ListFeed[] = []

  /** @param options - where the lists are kept, and OpenAtelier's own. */
  constructor(private readonly options: ListsOptions) {
    this.official = this.feed(options.official.url, options.official.keys)
  }

  /**
   * Take up what is kept on disk.
   * @param added - the addresses of the added lists.
   */
  async restore(added: readonly string[]): Promise<void> {
    this.added = added.map(url => this.feed(url))
    await Promise.all(this.feeds().map(feed => feed.restore()))
  }

  /** @param signal - ends it. @returns once every list was fetched or given up. */
  async refresh(signal: AbortSignal): Promise<void> {
    await Promise.all(this.feeds().map(feed => feed.refresh(signal)))
  }

  /** @returns the addresses of the added lists. */
  addedUrls(): readonly string[] {
    return this.added.map(feed => feed.url)
  }

  /**
   * Add a list, once it could be read.
   * @param url - its address.
   * @param signal - ends it.
   * @returns whether it is there now.
   */
  async add(url: string, signal: AbortSignal): Promise<AddListResult> {
    if (this.feeds().some(feed => feed.url === url)) return 'known'
    const feed = this.feed(url)
    await feed.refresh(signal)
    if (feed.list === undefined) return 'unreadable'
    this.added = [...this.added, feed]
    return 'added'
  }

  /** Forget an added list. Installed plugins of it stay and get no newer versions. @param url - its address. */
  async remove(url: string): Promise<void> {
    this.added = this.added.filter(feed => feed.url !== url)
    await rm(this.pathOf(url), { force: true })
  }

  /** @returns the added lists for the page. */
  describeAdded(): readonly AddedList[] {
    return this.added.map(({ url, list, status }) => ({
      url, name: list?.name ?? url, count: list?.plugins.length ?? 0, isOutOfReach: status.state !== 'fresh',
    }))
  }

  /** @returns every plugin on offer, OpenAtelier's first; one that passes itself off as official is left out. */
  offers(): readonly Offer[] {
    const { list } = this.official
    const offers: Offer[] = (list?.plugins ?? []).map(plugin => ({
      plugin, origin: 'official', list: this.official.url, listName: list?.name ?? '',
    }))
    const taken = new Set(offers.map(({ plugin }) => plugin.id))
    for (const feed of this.added) {
      for (const plugin of feed.list?.plugins ?? []) {
        if (taken.has(plugin.id) || this.isImpostor(plugin.id, plugin.title)) continue
        taken.add(plugin.id)
        offers.push({ plugin, origin: 'personal', list: feed.url, listName: feed.list?.name ?? feed.url })
      }
    }
    return offers
  }

  /** @param id - a package name. @returns the plugin on offer under it. */
  find(id: string): Offer | undefined {
    return this.offers().find(({ plugin }) => plugin.id === id)
  }

  /**
   * Whether a package is one OpenAtelier's signed list names by its checksum.
   * @param id - the package's name.
   * @param checksum - its SHA-256.
   * @returns whether it is.
   */
  isOfficialPackage(id: string, checksum: string): boolean {
    const plugin = this.official.list?.plugins.find(entry => entry.id === id)
    return plugin?.releases.some(release => release.sha256 === checksum) === true
  }

  /**
   * Whether something that is not from OpenAtelier bears the name of what is.
   * @param id - its package name.
   * @param title - its name for the user.
   * @returns whether it does.
   */
  isImpostor(id: string, title: LocalizedText): boolean {
    const official = this.official.list?.plugins ?? []
    if (id.startsWith(RESERVED_SCOPE) || official.some(plugin => plugin.id === id)) return true
    const titles = new Set(official.flatMap(plugin => wordsOf(plugin.title)))
    return wordsOf(title).some(word => titles.has(word))
  }

  private feeds(): readonly ListFeed[] {
    return [this.official, ...this.added]
  }

  private feed(url: string, keys?: readonly string[]): ListFeed {
    const { stallTimeoutMs, now, log } = this.options
    return new ListFeed({ url, path: this.pathOf(url), keys, stallTimeoutMs, now, log })
  }

  private pathOf(url: string): string {
    return join(this.options.folder, `${sha256(Buffer.from(url))}.json`)
  }
}
