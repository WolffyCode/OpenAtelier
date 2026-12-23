/** Fetch-once cache of the change summaries the Host serves for announced `workspace/changes` events. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { changesSummaryUrl, isChangesSummary, isOfChanges, type ChangesSummary } from '../changes.ts'
import type { ChangesSources } from './changes-sources.ts'
import { HostReadStore } from './host-read-store.ts'

/** A summary, `'missing'` once the Host no longer serves it, or `'loading'` while the request runs. */
export type ChangesSummaryState = ChangesSummary | 'missing' | 'loading'

/** One browser plugin's summary reads; a summary or a missing answer is kept until the connection is replaced. */
export class ChangesSummaryStore extends HostReadStore<ChangesSummaryState> {
  /** @param sources - answer for Sessions the Host does not serve. */
  constructor(private readonly sources: Pick<ChangesSources, 'of' | 'subscribe'>) {
    super({
      loading: 'loading',
      failed: 'missing',
      retryable: () => false,
      decode: async (response) => {
        if (!response.ok) return 'missing'
        const value: unknown = await response.json()
        return isChangesSummary(value) ? value : 'missing'
      },
    })
    sources.subscribe((sessionId, seq) => { this.drop(url => isOfChanges(url, sessionId, seq)) })
  }

  /**
   * Read one summary once; a later read of the same coordinates returns the cached state.
   * @param sessionId - viewed Session.
   * @param seq - the announcing event's sequence.
   * @returns after the state is published.
   */
  load(sessionId: SessionId, seq: number): Promise<void> {
    const url = changesSummaryUrl(sessionId, seq)
    const source = this.sources.of(sessionId)
    if (source === undefined) return this.loadUrl(url)
    this.publish(url, source.summary(sessionId, seq) ?? 'missing')
    return Promise.resolve()
  }
}
