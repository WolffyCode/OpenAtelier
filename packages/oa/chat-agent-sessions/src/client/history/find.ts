/** Full-text search before the rendered, contiguous history window. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostBackend } from '@openatelier/backend-contract'
import type { HistoryWindow, TimelineFeed } from '../timeline-sync/feed.ts'
import type { TaskFeed } from '../tasks/feed.ts'

/** One message and the provider's estimated occurrence count until its text is rendered. */
export interface EarlierHit {
  readonly seq: number
  readonly count: number
}

type Source = { feed: TimelineFeed; timeline: Pick<HostBackend['timeline'], 'search'> } | { feed: TaskFeed }

/** The search bar uses session ids; only the selected feed knows the corresponding host and agent. */
export class HistoryFind {
  private readonly absent = createSnapshotStore<HistoryWindow | undefined>(undefined)

  /** @param sources - Open session bindings, including read-only CLI histories. */
  constructor(private readonly sources: ReadonlyMap<SessionId, Source>) {}

  /**
   * @param session - A bound session, never a draft.
   * @returns The current coverage and subsequent changes to it.
   */
  window(session: SessionId): HostObservable<HistoryWindow | undefined> {
    return this.sources.get(session)?.feed.window ?? this.absent
  }

  /**
   * @param session - The conversation being searched.
   * @param query - Literal search text. The provider handles case and internal whitespace.
   * @param signal - Discard a late answer when the bar closes or the query changes.
   * @returns Cumulative positions, oldest first. A failed batch rejects rather than finishing the search.
   */
  async *earlier(session: SessionId, query: string, signal: AbortSignal): AsyncGenerator<readonly EarlierHit[]> {
    const source = this.sources.get(session)
    const initial = source?.feed.window.getSnapshot()
    const words = query.trim()
    if (!source || !initial?.hasOlder || !words) return
    const currentSearch = () => !signal.aborted && this.sources.get(session) === source
    if (!('timeline' in source)) {
      // The daemon has no child search endpoint. Render its pages and use local matches only.
      while (currentSearch() && source.feed.window.getSnapshot()?.hasOlder) {
        const loaded = await source.feed.older()
        if (!loaded && source.feed.window.getSnapshot()?.hasOlder) {
          throw /* plain-error: The child feed owns the display-safe diagnostic. */ new Error('Incomplete task history')
        }
      }
      return
    }
    const { feed, timeline } = source
    const hits: EarlierHit[] = []
    let cursor: number | undefined
    for (;;) {
      if (!currentSearch()) return
      const page = await timeline.search({ agentId: feed.agentId, query: words, ...cursor === undefined ? {} : { cursor } })
      if (!currentSearch()) return
      const current = feed.window.getSnapshot()
      if (page.epoch !== initial.epoch || current?.epoch !== initial.epoch || current.rewind !== initial.rewind) {
        throw /* plain-error: The result refers to a different timeline. */ new Error('History changed during search')
      }
      if (page.error) throw /* plain-error: Search failure is distinct from a successful empty result. */ new Error(page.error)
      let reachedWindow = false
      for (const location of page.locations) {
        if (location.seq >= current.firstSeq) {
          reachedWindow = true
          break
        }
        hits.push({ seq: location.seq, count: location.count ?? 1 })
      }
      yield hits.filter(hit => hit.seq < current.firstSeq)
      if (reachedWindow || page.nextCursor === null) return
      if (page.nextCursor <= (cursor ?? 0)) {
        throw /* plain-error: A repeated position would read the same batch forever. */ new Error('Search did not advance')
      }
      cursor = page.nextCursor
    }
  }

  /**
   * @param session - The conversation being searched.
   * @param seq - Source position of the message to reveal.
   * @param signal - Caller lifetime shared with prompt navigation.
   * @returns Whether the feed now covers that position in the same session.
   */
  async readBack(session: SessionId, seq: number, signal: AbortSignal): Promise<boolean> {
    const source = this.sources.get(session)
    if (!source || !('timeline' in source)) return false
    const covered = await source.feed.readBack(seq, signal)
    return covered && this.sources.get(session) === source
  }
}
