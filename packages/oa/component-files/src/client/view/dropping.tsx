/**
 * Dragging over a tree (目录树规格 3.8): which folder something would go into, the folder opening and the tree scrolling as
 * it rests there, and the words beside the pointer that say what letting go would do.
 * @module
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type HTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { FileBrowserControls } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { dropVerdict, UNTOLD, type Dragged, type DropVerdict, type TreeDrag } from '../dragging.ts'
import { canDragOut, dragOut, incomingFiles, knowsPlaces } from '../host-files.ts'
import type { FilesLocaleKey } from '../locales.ts'
import { itemsOf, type FilesTranslate } from '../menu.ts'
import { folderPathOf, haveSamePaths } from '../paths.ts'
import css from './dropping.module.css'

/** A folder opens once something has rested on it this long. */
const OPENS_AFTER_MS = 700
/** This near its upper or lower edge the tree scrolls, by so much each time the page is told of the drag. */
const EDGE_PX = 28
const SCROLL_STEP_PX = 14
/** Where the words stand from the pointer. */
const WORDS_OFFSET_PX = 14
/** What a drag of this window is told to the page as; the trees know the rest from {@link TreeDrag}. */
const DRAG_TYPE = 'application/x-openatelier-files'
const FILES_TYPE = 'Files'

type Refusal = Extract<DropVerdict, { type: 'refused' }>['reason']

const REASON_KEYS = {
  'into-itself': 'drop.intoItself', 'already-here': 'drop.alreadyHere', 'read-only': 'menu.readOnly', 'no-path': 'drop.noPath',
} as const satisfies Record<Refusal, FilesLocaleKey>

/** What a tree's drags ask of its tab. */
export interface DropPorts {
  /** The absolute path of the tree's directory. */
  readonly directory: string
  /** The window's drag of its own files. */
  readonly drag: TreeDrag
  readonly controls: () => FileBrowserControls | undefined
  /** Something was let go over a folder. */
  readonly onDrop: (dragged: Dragged, into: string, mode: 'move' | 'copy') => void
  /** Something was let go that cannot go there, which was not known before. @param reason - the words. */
  readonly onRefused: (reason: FilesLocaleKey) => void
  readonly t: FilesTranslate
}

/** What letting go would do now. */
interface Hovering {
  /** The folder's absolute path. */
  readonly folder: string
  readonly verdict: DropVerdict
  /** What is dragged: a name, or how many. */
  readonly what: string
}

/** The drag of a tree: what the element around it hears, and what it shows. */
export interface TreeDropping {
  readonly handlers: Pick<HTMLAttributes<HTMLElement>, 'onDragStart' | 'onDragEnd' | 'onDragOver' | 'onDragLeave' | 'onDrop'>
  /** The absolute path of the folder things would go into; undefined while nothing would go anywhere. */
  readonly into: string | undefined
  /** The words beside the pointer. */
  readonly words: ReactNode
}

function isSame(first: Hovering | undefined, second: Hovering): boolean {
  return first?.folder === second.folder && first.what === second.what && JSON.stringify(first.verdict) === JSON.stringify(second.verdict)
}

/** The folder under the pointer: the row's, the one its file is in, or the directory beside the rows. */
function folderUnder(target: Element, directory: string): { readonly path: string; readonly isRow: boolean } {
  const part = target.closest('[data-files-part]')?.getAttribute('data-files-part')
  if (part !== null && part !== undefined) return { path: part, isRow: true }
  const row = target.closest('[data-files-path]')
  const path = row?.getAttribute('data-files-path') ?? undefined
  if (row === null || path === undefined) return { path: directory, isRow: false }
  // The tree knows the root of the whole disk without its separator.
  if (row.getAttribute('data-files-entry') === 'directory') return { path: path === '' ? directory : path, isRow: true }
  return { path: folderPathOf(path), isRow: false }
}

function scrollNearEdge(within: Element, pointerY: number): void {
  const scroller = within.querySelector('[data-files-body]')
  if (scroller === null) return
  const { top, bottom } = scroller.getBoundingClientRect()
  if (pointerY < top + EDGE_PX) scroller.scrollTop -= SCROLL_STEP_PX
  else if (pointerY > bottom - EDGE_PX) scroller.scrollTop += SCROLL_STEP_PX
}

/** An empty picture, as the words beside the pointer say more than a picture of the row. */
function noPicture(): Element {
  return document.createElement('canvas')
}

/**
 * Follow drags over a tree.
 * @param given - what the drags ask of the tab.
 * @returns the handlers and what to show.
 */
export function useTreeDropping(given: DropPorts): TreeDropping {
  // A drag goes on while the tab is drawn again.
  const ports = useRef(given)
  useLayoutEffect(() => { ports.current = given })
  const [hovering, setHovering] = useState<Hovering>()
  const words = useRef<HTMLDivElement>(null)
  const opening = useRef<{ readonly folder: string; readonly timer: number } | undefined>(undefined)

  const rest = useCallback((folder: string | undefined): void => {
    if (opening.current?.folder === folder) return
    window.clearTimeout(opening.current?.timer)
    opening.current = folder === undefined
      ? undefined
      : { folder, timer: window.setTimeout(() => { ports.current.controls()?.openDirectory(folder) }, OPENS_AFTER_MS) }
  }, [])
  const leave = useCallback((): void => {
    rest(undefined)
    setHovering(undefined)
  }, [rest])
  useEffect(() => leave, [leave])

  const handlers = useMemo((): TreeDropping['handlers'] => {
    const verdictOver = (event: DragEvent, dragged: Dragged | typeof UNTOLD | undefined, folder: string): DropVerdict => {
      const name = folder.slice(folder.lastIndexOf('/') + 1)
      const { directory, controls } = ports.current
      const entry = folder === directory ? undefined : controls()?.listedIn(folderPathOf(folder))?.find(each => each.name === name)
      return dropVerdict(dragged, { path: folder, isReadOnly: entry?.isReadOnly === true }, event.altKey)
    }
    /** What is over the tree, as far as it is told before it is let go. */
    const draggedNow = (transfer: DataTransfer): Dragged | typeof UNTOLD | undefined => {
      const { drag } = ports.current
      if (transfer.types.includes(DRAG_TYPE) || drag.isSure) return drag.current
      if (drag.current !== undefined) return UNTOLD
      return knowsPlaces() ? { root: undefined, items: [] } : undefined
    }
    return {
      onDragStart: (event) => {
        const { directory, drag, controls } = ports.current
        const path = (event.target as Element).closest('[data-files-path]')?.getAttribute('data-files-path')
        const tree = controls()
        if (path === null || path === undefined || tree === undefined) return
        const items = itemsOf(tree.commandEntries(path))
        if (items.length === 0) return
        drag.start({ root: directory, items }, canDragOut())
        if (canDragOut()) {
          // The system drags them from here on, and brings them back to the trees as files.
          event.preventDefault()
          dragOut(items.map(item => item.path))
          return
        }
        event.dataTransfer.effectAllowed = 'copyMove'
        event.dataTransfer.setData(DRAG_TYPE, '')
        event.dataTransfer.setDragImage(noPicture(), 0, 0)
      },
      onDragEnd: () => {
        ports.current.drag.end()
        leave()
      },
      onDragOver: (event) => {
        const { types } = event.dataTransfer
        if (!types.includes(DRAG_TYPE) && !types.includes(FILES_TYPE)) return
        event.preventDefault()
        event.stopPropagation()
        const { directory, t } = ports.current
        const dragged = draggedNow(event.dataTransfer)
        const { path, isRow } = folderUnder(event.target as Element, directory)
        const verdict = verdictOver(event, dragged, path)
        const known = dragged === undefined || dragged === UNTOLD ? [] : dragged.items
        const count = known.length === 0 ? event.dataTransfer.items.length : known.length
        const [first] = known
        const what = count === 1 && first !== undefined ? first.name : t('drop.count', { count: String(count) })
        // What the system lets a drag be is a copy; what happens is this tree's to say.
        event.dataTransfer.dropEffect = dropEffectOf(verdict, types.includes(FILES_TYPE))
        rest(isRow && verdict.type !== 'refused' ? path : undefined)
        scrollNearEdge(event.currentTarget, event.clientY)
        const next: Hovering = { folder: path, verdict, what }
        setHovering(now => isSame(now, next) ? now : next)
        words.current?.style.setProperty('translate', `${String(event.clientX + WORDS_OFFSET_PX)}px ${String(event.clientY + WORDS_OFFSET_PX)}px`)
      },
      onDragLeave: (event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) leave()
      },
      onDrop: (event) => {
        leave()
        const { types } = event.dataTransfer
        if (!types.includes(DRAG_TYPE) && !types.includes(FILES_TYPE)) return
        event.preventDefault()
        event.stopPropagation()
        const { directory, drag, onDrop, onRefused } = ports.current
        const dragged = droppedFiles(event.dataTransfer, drag)
        drag.end()
        const { path } = folderUnder(event.target as Element, directory)
        const verdict = verdictOver(event, dragged, path)
        if (verdict.type === 'refused') onRefused(REASON_KEYS[verdict.reason])
        else if (dragged !== undefined && verdict.type !== 'put') onDrop(dragged, path, verdict.type)
      },
    }
  }, [rest, leave])

  const { t } = given
  const isRefused = hovering?.verdict.type === 'refused'
  return {
    handlers,
    into: hovering === undefined || isRefused ? undefined : hovering.folder,
    words: hovering === undefined ? null : createPortal(
      <div ref={words} className={`${V1_TOKENS_CLASS} ${css.words}`} data-refused={isRefused || undefined} data-oa-files-drag role="status">
        <b>{hovering.what}</b>{wordsOf(hovering, t)}
      </div>, document.body),
  }
}

function dropEffectOf({ type }: DropVerdict, isFromSystem: boolean): 'none' | 'copy' | 'move' {
  if (type === 'refused') return 'none'
  return isFromSystem || type === 'put' ? 'copy' : type
}

const DOING_KEYS = { move: 'drop.move', copy: 'drop.copy', put: 'drop.put' } as const satisfies Record<'move' | 'copy' | 'put', FilesLocaleKey>

function wordsOf({ folder, verdict }: Hovering, t: FilesTranslate): string {
  if (verdict.type === 'refused') return t(REASON_KEYS[verdict.reason])
  return t(DOING_KEYS[verdict.type], { folder: workspaceTitleOf(folder) || folder })
}

/**
 * What was let go: the window's own drag, which the system brings back as files, or another program's files.
 * @param transfer - what the drop carries.
 * @param drag - the window's drag.
 * @returns the files; undefined when nobody tells where they are.
 */
export function droppedFiles(transfer: DataTransfer, drag: TreeDrag): Dragged | undefined {
  if (transfer.types.includes(DRAG_TYPE)) return drag.current
  const { items } = incomingFiles(transfer)
  const own = drag.current
  if (own !== undefined && haveSamePaths(own.items, items)) return own
  return items.length === 0 ? undefined : { root: undefined, items }
}
