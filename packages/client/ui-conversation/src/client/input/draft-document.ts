/**
 * The content of one Session's draft as every composer showing that Session reads and writes it (OpenAtelier K12: the
 * same conversation in several cards edits one draft). Composers hold their own editor, caret and undo history and
 * meet only here: each writes what it typed and takes what another wrote. It lives in the Session's input shell, one
 * per window; a store kept by the Host would offer this same face, so the composers would not change.
 */

/** A writer of the document: the composer whose edit it was. */
export type DraftWriter = object

/** The document at one moment: serialized content, and a revision that grows with every write. */
export interface DraftDocumentSnapshot {
  readonly content: string | undefined
  readonly revision: number
}

/** The shared draft content of one Session. */
export class DraftDocument {
  private snapshot: DraftDocumentSnapshot = { content: undefined, revision: 0 }
  private readonly listeners = new Set<(writer: DraftWriter) => void>()

  /**
   * The document as the composers last wrote it.
   * @returns the content and its revision.
   */
  getSnapshot(): DraftDocumentSnapshot {
    return this.snapshot
  }

  /**
   * Record what one composer wrote; every other subscriber hears who wrote it.
   * @param content - the serialized content.
   * @param writer - the composer that wrote it.
   */
  write(content: string, writer: DraftWriter): void {
    if (content === this.snapshot.content) return
    this.snapshot = { content, revision: this.snapshot.revision + 1 }
    for (const listener of this.listeners) listener(writer)
  }

  /**
   * Hear each write.
   * @param listener - called with the writer after each write.
   * @returns the disposer.
   */
  subscribe(listener: (writer: DraftWriter) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}
