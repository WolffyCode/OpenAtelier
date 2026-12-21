/**
 * The files that were cut or copied in a tree, one set for the whole window, so that they can be pasted in another.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'

/** A file or folder of a tree, as an operation takes it. */
export interface TreeItem {
  /** Its absolute path. */
  readonly path: string
  readonly name: string
  readonly isFolder: boolean
}

/** What is held to be pasted. */
export interface HeldFiles {
  /** Cut files are moved, once; copied ones stay and can be pasted again. */
  readonly mode: 'cut' | 'copy'
  /** The absolute path of the tree's directory they were taken in. */
  readonly root: string
  readonly items: readonly TreeItem[]
}

/** The window's held files. */
export class FilesClipboard {
  private readonly source = new ValueSource<HeldFiles | undefined>(undefined)
  /** What is held now. */
  readonly held: HostObservable<HeldFiles | undefined> = this.source

  /** @param files - what to hold in place of what is held. */
  hold(files: HeldFiles): void {
    this.source.set(files)
  }

  /**
   * Let go of files that were moved.
   * @param files - them; ones held since stay.
   */
  release(files: HeldFiles): void {
    if (this.source.getSnapshot() === files) this.source.set(undefined)
  }
}
