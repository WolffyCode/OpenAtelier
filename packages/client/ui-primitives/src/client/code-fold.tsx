/** The one rule for long code: the head and tail stay, the middle opens on request, and what is being read stays put. */
import { useCallback, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { CodeToolbarLabels } from './CodeFrame.tsx'
import { FoundText, useFoundInFolded } from './folded-find.tsx'
import css from './CodeFrame.module.css'

/** Lines a long block shows before its middle is opened: half from its head, half from its tail. */
export const CODE_MAX_LINES = 16

/** Fewer hidden lines than this are shown, since the control that would open them takes a line itself. */
export const MIN_HIDDEN_LINES = 5

/** Where a block's middle is hidden, and whether the reader opened it. */
export interface CodeFold {
  /** Whether the block is long enough to hide its middle. */
  readonly canFold: boolean
  readonly expanded: boolean
  /** Lines between the head and the tail. */
  readonly hidden: number
  /** Lines shown before the hidden ones. */
  readonly headLines: number
  /** Lines shown after the hidden ones. */
  readonly tailLines: number
  /** Whether a find looks for something in the block, which has its middle on the page. */
  readonly isFound: boolean
  readonly toggle: () => void
  /** Open the middle where it is. */
  readonly open: () => void
}

/** The nearest ancestor that scrolls vertically; undefined when nothing around the element scrolls. */
function scrollportOf(element: Element): HTMLElement | undefined {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent)
    const canScroll = overflowY === 'auto' || overflowY === 'scroll'
    if (canScroll && parent.scrollHeight > parent.clientHeight) return parent
  }
  return undefined
}

/**
 * Change a block's height while one of its edges stays where it is on screen.
 * @param element - the block, or the part of it whose edge is held.
 * @param edge - the edge the reader is looking at.
 * @param change - the state change that alters the height.
 */
export function keepInPlace(element: Element | null, edge: 'top' | 'bottom', change: () => void): void {
  if (element === null) {
    change()
    return
  }
  const before = element.getBoundingClientRect()[edge]
  flushSync(change)
  const moved = element.getBoundingClientRect()[edge] - before
  if (moved === 0) return
  const scrollport = scrollportOf(element)
  if (scrollport === undefined) return
  // A canvas draws its cards at a zoom, which places on screen count and scrolling does not.
  const zoom = scrollport.offsetHeight === 0 ? 1 : scrollport.getBoundingClientRect().height / scrollport.offsetHeight
  scrollport.scrollTop += moved / zoom
}

/**
 * Track whether a block's middle is open. Opening keeps the block's top in place; closing keeps its end. A block that
 * was read while it was being written stays open when it is finished, so nothing jumps; one met finished starts closed.
 * @param root - the block.
 * @param text - its text.
 * @param total - lines in the block.
 * @param isLive - whether it is still being written; its lines are then all shown.
 * @param maxLines - lines shown while the middle is hidden.
 * @returns the fold and its toggle.
 */
export function useCodeFold(
  root: RefObject<Element | null>, text: string, total: number, isLive: boolean, maxLines: number = CODE_MAX_LINES,
): CodeFold {
  const [expanded, setExpanded] = useState(isLive)
  const toggle = useCallback(() => {
    keepInPlace(root.current, expanded ? 'bottom' : 'top', () => { setExpanded(!expanded) })
  }, [expanded, root])
  const open = useCallback(() => { setExpanded(true) }, [])
  const hidden = total - maxLines
  const headLines = Math.ceil(maxLines / 2)
  const canFold = !isLive && hidden >= MIN_HIDDEN_LINES
  const isFound = useFoundInFolded(root, text, canFold && !expanded)
  return { canFold, expanded, hidden, headLines, tailLines: maxLines - headLines, isFound, toggle, open }
}

/**
 * Render a block's lines with the middle hidden or open.
 * @param fold - the block's fold.
 * @param total - lines in the block.
 * @param labels - localized words of the control.
 * @param renderLines - renders the lines from `start` up to `end`.
 * @returns the lines and, for a long block, the control between or after them.
 */
export function foldedLines(
  fold: CodeFold,
  total: number,
  labels: Pick<CodeToolbarLabels, 'expandRestLabel' | 'collapseRestLabel'>,
  renderLines: (start: number, end: number) => ReactNode,
): ReactNode {
  if (!fold.canFold) return renderLines(0, total)
  const control = (
    <button type="button" className={css.rest} aria-expanded={fold.expanded} onClick={fold.toggle}>
      {fold.expanded ? labels.collapseRestLabel : labels.expandRestLabel(fold.hidden)}
    </button>
  )
  if (fold.expanded && !fold.isFound) return <>{renderLines(0, total)}{control}</>
  const tailStart = total - fold.tailLines
  return (
    <>
      {renderLines(0, fold.headLines)}
      {!fold.expanded && control}
      {fold.isFound && <FoundText isHidden={!fold.expanded} onFound={fold.open}>{renderLines(fold.headLines, tailStart)}</FoundText>}
      {renderLines(tailStart, total)}
      {fold.expanded && control}
    </>
  )
}
