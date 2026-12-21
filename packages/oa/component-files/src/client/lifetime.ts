/**
 * What is kept of a tab's tree outside its drawing, for as long as the tab is there: the signal DSH's file browser
 * keeps the tree by — what is listed, open, scrolled to and searched for — and the controls its menus and keys use.
 * @module
 */
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { TabSession } from '@openatelier/canvas/client/tab-sessions'

/** One tab's lifetime. */
export class TreeLifetime implements TabSession {
  private readonly controller = new AbortController()
  /** Ends with the tab. */
  readonly signal: AbortSignal = this.controller.signal
  /** The tree's controls while it is drawn. */
  controls: FileBrowserControls | undefined
  /** Where a question about the tree grows from, in window pixels, while the tab is drawn. */
  anchor: (() => DOMRect) | undefined
  /** Opens the folder picker while the tab is drawn. */
  chooseFolder: (() => void) | undefined

  /** The tab is gone. */
  dispose(): void {
    this.controller.abort()
  }
}
