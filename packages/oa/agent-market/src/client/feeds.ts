/** Servers of registries, which are asked for page by page as the user scrolls or searches. @module */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { MarketItem, ServerPage } from '../types.ts'

/** What came of one search in one registry so far. */
export interface Feed {
  readonly items: readonly MarketItem[]
  /** Where the next page begins; undefined at the end, and before the first one came. */
  readonly next?: string
  readonly state: 'asking' | 'idle' | 'failed'
}

type Ask = (sourceId: string, search: string, from: string | null, signal: AbortSignal) => Promise<RemoteResult<ServerPage>>

/** The user types on; only what stays for a moment is asked for. */
const SETTLE_MS = 400

/** @param sourceId - a registry. @param search - what is typed. @returns the key of their feed. */
export function feedKey(sourceId: string, search: string): string {
  return `${sourceId}\n${search.trim().toLowerCase()}`
}

/** The feeds of one window. */
export class Feeds {
  private readonly feeds = new Map<string, Feed>()
  private waiting = new AbortController()

  /**
   * @param ask - asks the Host.
   * @param changed - called after every change.
   */
  constructor(private readonly ask: Ask, private readonly changed: () => void) {}

  /** @returns every feed by {@link feedKey}. */
  all(): ReadonlyMap<string, Feed> {
    return new Map(this.feeds)
  }

  /** What was found is old. */
  forget(): void {
    this.stop()
    this.feeds.clear()
  }

  /**
   * Look at a search in some registries: what is asked for another one is given up.
   * @param sourceIds - the registries.
   * @param search - what is typed, empty for everything.
   */
  look(sourceIds: readonly string[], search: string): void {
    this.stop()
    const missing = sourceIds.filter(sourceId => !this.feeds.has(feedKey(sourceId, search)))
    if (missing.length === 0) return
    const { signal } = this.waiting
    for (const sourceId of missing) this.feeds.set(feedKey(sourceId, search), { items: [], state: 'asking' })
    this.changed()
    const timer = setTimeout(() => { for (const sourceId of missing) void this.fetch(sourceId, search, signal) }, search === '' ? 0 : SETTLE_MS)
    signal.addEventListener('abort', () => { clearTimeout(timer) }, { once: true })
  }

  /** Ask for the next page of a search, or for the one that failed. @param sourceId - the registry. @param search - what is typed. */
  more(sourceId: string, search: string): void {
    const feed = this.feeds.get(feedKey(sourceId, search))
    const hasMore = feed?.state === 'failed' || feed?.state === 'idle' && feed.next !== undefined
    if (feed === undefined || !hasMore) return
    this.feeds.set(feedKey(sourceId, search), { ...feed, state: 'asking' })
    this.changed()
    void this.fetch(sourceId, search, this.waiting.signal)
  }

  /** Give up what is asked for. */
  stop(): void {
    this.waiting.abort()
    this.waiting = new AbortController()
    for (const [key, feed] of this.feeds) {
      if (feed.state !== 'asking') continue
      if (feed.items.length === 0) this.feeds.delete(key)
      else this.feeds.set(key, { ...feed, state: 'idle' })
    }
  }

  private async fetch(sourceId: string, search: string, signal: AbortSignal): Promise<void> {
    const key = feedKey(sourceId, search)
    const { items: before = [], next } = this.feeds.get(key) ?? {}
    const result = await this.ask(sourceId, search.trim(), next ?? null, signal)
    if (signal.aborted) return
    if (result.ok) {
      const known = new Set(before.map(({ id }) => id))
      const { items, next: following } = result.value
      this.feeds.set(key, {
        items: [...before, ...items.filter(({ id }) => !known.has(id))], state: 'idle', ...following === undefined ? {} : { next: following },
      })
    } else this.feeds.set(key, { items: before, state: 'failed', ...next === undefined ? {} : { next } })
    this.changed()
  }
}
