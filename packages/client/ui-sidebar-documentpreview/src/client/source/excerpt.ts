/** What is selected in a source preview, told to whatever surface shows it. */

/** The source lines a selection touches, whole. Only lines in view are drawn, so the browser's own selection may lack some. */
export interface SourceExcerpt {
  readonly text: string
  /** 1-based first and last line, in the loaded part of the file. */
  readonly firstLine: number
  readonly lastLine: number
}

declare global {
  interface HTMLElementEventMap {
    /** Bubbles from a source preview whenever its selection changes; null once nothing is selected. */
    'dsh-source-selection': CustomEvent<SourceExcerpt | null>
  }
}

/**
 * Tell the surface around a source preview what is selected.
 * @param from - element of the preview.
 * @param excerpt - the selection, or null.
 */
export function announceExcerpt(from: HTMLElement, excerpt: SourceExcerpt | null): void {
  from.dispatchEvent(new CustomEvent('dsh-source-selection', { bubbles: true, detail: excerpt }))
}
