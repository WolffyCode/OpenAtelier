/**
 * Files dragged over the window's trees (目录树规格 3.8): what is dragged, and what letting go of it over a folder would
 * do. The drawing of a drag is the view's.
 * @module
 */
import type { TreeItem } from './clipboard.ts'
import { folderPathOf } from './paths.ts'

/** What is dragged. */
export interface Dragged {
  /** The absolute path of the directory of the tree it comes from; undefined for another program's files. */
  readonly root: string | undefined
  readonly items: readonly TreeItem[]
}

/** A folder something is dragged over. */
export interface DropFolder {
  /** Its absolute path. */
  readonly path: string
  readonly isReadOnly: boolean
}

/** What letting go would do. */
export type DropVerdict =
  | { readonly type: 'move' | 'copy' }
  | { readonly type: 'refused'; readonly reason: 'into-itself' | 'already-here' | 'read-only' | 'no-path' }

/**
 * What letting go of files over a folder would do.
 * @param dragged - the files; undefined for files whose place the page is not told, as a browser does not.
 * @param folder - the folder.
 * @param isCopying - whether the key for copying is held.
 * @returns what it would do, or why nothing.
 */
export function dropVerdict(dragged: Dragged | undefined, folder: DropFolder, isCopying: boolean): DropVerdict {
  if (dragged === undefined) return { type: 'refused', reason: 'no-path' }
  if (folder.isReadOnly) return { type: 'refused', reason: 'read-only' }
  const isInside = dragged.items.some(({ path, isFolder }) => isFolder && (folder.path === path || folder.path.startsWith(`${path}/`)))
  if (isInside) return { type: 'refused', reason: 'into-itself' }
  if (dragged.root === undefined || isCopying) return { type: 'copy' }
  if (dragged.items.every(({ path }) => folderPathOf(path) === folder.path)) return { type: 'refused', reason: 'already-here' }
  return { type: 'move' }
}

/** What is dragged from a tree of this window: a drag tells the trees it passes over nothing of what it carries. */
export class TreeDrag {
  private dragged: Dragged | undefined

  /** What is dragged now; undefined while nothing of a tree is. */
  get current(): Dragged | undefined {
    return this.dragged
  }

  /** @param dragged - what is dragged from now on. */
  start(dragged: Dragged): void {
    this.dragged = dragged
  }

  /** The drag is over, wherever it was let go. */
  end(): void {
    this.dragged = undefined
  }
}
