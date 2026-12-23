/** Changed files of Sessions the Host's recorder does not follow, told by whoever shows those Sessions. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChangesDiff, ChangesSummary } from '../changes.ts'

/**
 * Hears that what a source said does not hold any more.
 * @param sessionId - one of the source's Sessions.
 * @param seq - the event whose turn it is; absent for every turn of the Session.
 */
export type ChangesListener = (sessionId: SessionId, seq?: number) => void

/** Answers for the `workspace/changes` events of its own Sessions. */
export interface ChangesSource {
  /**
   * @param sessionId - a viewed Session.
   * @returns whether this source answers for it.
   */
  owns(sessionId: SessionId): boolean
  /**
   * @param sessionId - one of its Sessions.
   * @param seq - the announcing event's sequence.
   * @returns what the turn changed, or undefined when it is not known any more.
   */
  summary(sessionId: SessionId, seq: number): ChangesSummary | undefined
  /**
   * @param sessionId - one of its Sessions.
   * @param seq - the announcing event's sequence.
   * @param index - the file's index in the summary.
   * @returns what changed in the file, or undefined when it is not known any more.
   */
  diff(sessionId: SessionId, seq: number, index: number): ChangesDiff | undefined
  /**
   * @param listener - told before a changed answer is asked for; a sequence may come to stand for another turn.
   * @returns the disposer.
   */
  subscribe(listener: ChangesListener): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Sources of changed files beside the Host's recorder. */
    changesSources: ChangesSources
  }
}

/** The registered sources. */
export class ChangesSources {
  private readonly sources = new Set<ChangesSource>()
  private readonly listeners = new Set<ChangesListener>()

  /**
   * Have a source answer for its Sessions.
   * @param source - the source.
   * @returns the disposer.
   */
  register(source: ChangesSource): () => void {
    this.sources.add(source)
    const unsubscribe = source.subscribe((sessionId, seq) => { for (const listener of this.listeners) listener(sessionId, seq) })
    return () => {
      unsubscribe()
      this.sources.delete(source)
    }
  }

  /**
   * Hear of every source's changed answers.
   * @param listener - told of each.
   * @returns the disposer.
   */
  subscribe(listener: ChangesListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Find who answers for a Session.
   * @param sessionId - a viewed Session.
   * @returns its source; undefined when the Host's recorder does.
   */
  of(sessionId: SessionId): ChangesSource | undefined {
    return [...this.sources].find(source => source.owns(sessionId))
  }
}
