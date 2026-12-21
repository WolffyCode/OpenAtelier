/**
 * How long a tab's tree is kept: as long as the tab, drawn or not. The tree itself — what is listed, open, scrolled to
 * and searched for — is kept by DSH's file browser until this signal ends.
 * @module
 */
import type { TabSession } from '@openatelier/canvas/client/tab-sessions'

/** One tab's lifetime. */
export class TreeLifetime implements TabSession {
  private readonly controller = new AbortController()
  /** Ends with the tab. */
  readonly signal: AbortSignal = this.controller.signal

  /** The tab is gone. */
  dispose(): void {
    this.controller.abort()
  }
}
