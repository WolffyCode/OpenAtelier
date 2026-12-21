/** Assemble iframe navigation and presentation without platform branches in consumers. */
import { IframeImpl } from './IframeImpl.ts'
import { IframePresentation } from './IframePresentation.ts'
import type { BrowserPage, BrowserPageOptions } from './BrowserPage.ts'

/**
 * Assemble an idle iframe provider and its DOM presentation.
 * @param options - saved navigation and callbacks.
 * @returns the Web page's navigation and presentation objects.
 */
export function createIframePage(options: BrowserPageOptions): BrowserPage {
  const presentation = new IframePresentation({
    loaded: (revision) => { frame.handleLoaded(revision) },
    failed: (revision) => { frame.handleLoadFailed(revision) },
    remounted: () => { frame.reload() },
  })
  const frame = new IframeImpl(options, presentation)
  return { frame, presentation }
}
