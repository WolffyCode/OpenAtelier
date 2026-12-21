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
  /** The absolute path of the tree's directory they were taken in; undefined for another program's files. */
  readonly root: string | undefined
  readonly items: readonly TreeItem[]
}

/** The window's held files. */
export class FilesClipboard {
  private readonly source = new ValueSource<HeldFiles | undefined>(undefined)
  /** What is held now. */
  readonly held: HostObservable<HeldFiles | undefined> = this.source

  /** The files the computer's clipboard has too, for as long as nothing else is put there. */
  private offered: HeldFiles | undefined

  /** @param files - what to hold in place of what is held. */
  hold(files: HeldFiles): void {
    this.source.set(files)
  }

  /** Held files went on the computer's clipboard too. @param files - them. */
  isOffered(files: HeldFiles): void {
    this.offered = files
  }

  /**
   * What a paste of another program's files, or of this window's own coming back, means.
   * @param items - what came.
   * @returns the held files while they are what came, to be pasted as they were cut or copied; else what came, to be copied.
   */
  broughtBy(items: readonly TreeItem[]): HeldFiles {
    const held = this.source.getSnapshot()
    const isHeld = held !== undefined && items.length === held.items.length
      && held.items.every(({ path }) => items.some(item => item.path === path))
    return isHeld ? held : { mode: 'copy', root: undefined, items }
  }

  /**
   * What a paste without any file means.
   * @param isTold - whether the page would have been told of the files on the computer's clipboard.
   * @returns the held files, unless they were there and something else was put in their place since.
   */
  leftWithout(isTold: boolean): HeldFiles | undefined {
    const held = this.source.getSnapshot()
    return isTold && held === this.offered ? undefined : held
  }

  /**
   * Let go of files that were moved.
   * @param files - them; ones held since stay.
   */
  release(files: HeldFiles): void {
    if (this.source.getSnapshot() === files) this.source.set(undefined)
  }
}
