/**
 * Files dragged over the window's trees (目录树规格 3.8): what is dragged, and what letting go of it over a folder would
 * do. The drawing of a drag is the view's.
 * @module
 */
import type { TreeItem } from './clipboard.ts'
import { incomingFiles } from './host-files.ts'
import { folderPathOf, haveSamePaths } from './paths.ts'

/** What a drag of this window is told to the page as; its trees know the rest from {@link TreeDrag}. */
export const DRAG_TYPE = 'application/x-openatelier-files'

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

/** Files that may be this window's own or another program's: which is only told once they are let go. */
export const UNTOLD = 'untold'

/** What letting go would do; `put` for what is only known then. */
export type DropVerdict =
  | { readonly type: 'move' | 'copy' | 'put' }
  | { readonly type: 'refused'; readonly reason: 'into-itself' | 'already-here' | 'read-only' | 'no-path' }

/**
 * What letting go of files over a folder would do.
 * @param dragged - the files, or {@link UNTOLD}; undefined for files whose place the page is not told, as a browser does not.
 * @param folder - the folder.
 * @param isCopying - whether the key for copying is held.
 * @returns what it would do, or why nothing.
 */
export function dropVerdict(dragged: Dragged | typeof UNTOLD | undefined, folder: DropFolder, isCopying: boolean): DropVerdict {
  if (dragged === undefined) return { type: 'refused', reason: 'no-path' }
  if (folder.isReadOnly) return { type: 'refused', reason: 'read-only' }
  if (dragged === UNTOLD) return { type: isCopying ? 'copy' : 'put' }
  const isInside = dragged.items.some(({ path, isFolder }) => isFolder && (folder.path === path || folder.path.startsWith(`${path}/`)))
  if (isInside) return { type: 'refused', reason: 'into-itself' }
  if (dragged.root === undefined || isCopying) return { type: 'copy' }
  if (dragged.items.every(({ path }) => folderPathOf(path) === folder.path)) return { type: 'refused', reason: 'already-here' }
  return { type: 'move' }
}

/**
 * What is dragged from a tree of this window. A drag tells the trees it passes over nothing of what it carries, and one
 * handed to the system ends without a word: the page is not told that it was let go elsewhere, and it comes back like any
 * other program's. So it is surely this window's own only until it leaves the window, and is forgotten at the first sign
 * that it is over.
 */
export class TreeDrag {
  private dragged: Dragged | undefined
  private rows: readonly TreeItem[] = []
  /** The system drags it; the page's own drags end with an event. */
  private isHandedOver = false
  private isOverWindow = false
  private hasLeft = false
  private isLetGo = false

  /** What was dragged last and may still be; what is let go is it only when its files are the same. */
  get current(): Dragged | undefined {
    return this.dragged
  }

  /** The rows that are dragged, without the files put away under them, which only go along where files are moved. */
  get entries(): readonly TreeItem[] {
    return this.rows
  }

  /** Whether what is dragged over the window can be nothing but {@link current}. */
  get isSure(): boolean {
    return this.dragged !== undefined && !this.hasLeft && !this.isLetGo
  }

  /**
   * Something of a tree is dragged from now on.
   * @param dragged - what.
   * @param isHandedOver - whether the system drags it, as files.
   * @param entries - its rows alone, when others go along that are put away under them.
   */
  start(dragged: Dragged, isHandedOver: boolean, entries: readonly TreeItem[] = dragged.items): void {
    this.dragged = dragged
    this.rows = entries
    this.isHandedOver = isHandedOver
    this.isOverWindow = true
    this.hasLeft = false
    this.isLetGo = false
  }

  /** A drag left the window. */
  leave(): void {
    if (this.isLetGo) this.end()
    this.isOverWindow = false
    this.hasLeft = true
  }

  /** A drag came into the window; the first word of one that began in it is the same. */
  enter(): void {
    if (this.isLetGo) this.end()
    this.isOverWindow = true
  }

  /** The pointer moved with no button held, so nothing is dragged any more. Over the window, its drop may still be on the way. */
  release(): void {
    if (this.isOverWindow) this.isLetGo = true
    else this.forget()
  }

  /** Somebody turned to another window, which tells nothing of what became of a drag of the system's. */
  forget(): void {
    if (this.isHandedOver) this.end()
  }

  /** The drag is over, wherever it was let go. */
  end(): void {
    this.dragged = undefined
  }
}

/** An element whose inside is another page: this one is not told of a drag that leaves the window from there. */
const OTHER_PAGES = 'iframe, webview'

/**
 * Follow what the window can tell of a drag that the system took over.
 * @param drag - the window's drag.
 * @returns the release.
 */
export function followDrag(drag: TreeDrag): () => void {
  const isBeyond = (place: EventTarget | null): boolean => place === null || (place instanceof Element && place.matches(OTHER_PAGES))
  const stopping = new AbortController()
  const hearing = { capture: true, signal: stopping.signal }
  // Between two elements of the window, each names the other.
  window.addEventListener('dragenter', (event) => { if (isBeyond(event.relatedTarget)) drag.enter() }, hearing)
  window.addEventListener('dragleave', (event) => { if (isBeyond(event.relatedTarget)) drag.leave() }, hearing)
  window.addEventListener('mousemove', (event) => { if (event.buttons === 0) drag.release() }, hearing)
  window.addEventListener('blur', () => { drag.forget() }, { signal: stopping.signal })
  // After whatever takes it, which asks what it is.
  window.addEventListener('drop', () => { drag.end() }, { signal: stopping.signal })
  return () => { stopping.abort() }
}

/**
 * What was let go: the window's own drag, which the system brings back as files, or another program's files.
 * @param transfer - what the drop carries.
 * @param drag - the window's drag.
 * @returns the files; undefined when nobody tells where they are.
 */
export function droppedFiles(transfer: DataTransfer, drag: TreeDrag): Dragged | undefined {
  if (transfer.types.includes(DRAG_TYPE)) return drag.current
  const { items, hasUnplaced, picture } = incomingFiles(transfer)
  const own = drag.current
  if (own !== undefined && !hasUnplaced && picture === undefined && haveSamePaths(own.items, items)) return own
  return items.length === 0 ? undefined : { root: undefined, items }
}
