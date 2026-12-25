/** The box beside what is pointed at. @module */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import css from './Usage.module.css'

/** How far it stands from what it is about, and from the edge of the window. */
const GAP = 8

interface Point { readonly left: number; readonly top: number }

/** Where the box goes: beside a column, or over a small square. */
type Side = 'beside' | 'over'

function placeBeside(target: DOMRect, box: DOMRect): Point {
  const right = target.right + GAP
  const fitsRight = right + box.width < window.innerWidth - GAP
  return { left: fitsRight ? right : target.left - GAP - box.width, top: Math.max(GAP, target.top + 10) }
}

function placeOver(target: DOMRect, box: DOMRect): Point {
  const middle = target.left + target.width / 2 - box.width / 2
  const over = target.top - box.height - GAP
  return { left: Math.max(GAP, Math.min(window.innerWidth - box.width - GAP, middle)), top: over > GAP ? over : target.bottom + GAP }
}

/**
 * Draw the box over everything else; the pointer goes through it.
 * @param props - what it is about, on which side it goes, and what it says.
 * @returns the box.
 */
export function Hint({ target, side, children }: { readonly target: Element; readonly side: Side; readonly children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<Point>()
  useLayoutEffect(() => {
    if (box.current === null) return
    const [around, own] = [target.getBoundingClientRect(), box.current.getBoundingClientRect()]
    setPlace(side === 'beside' ? placeBeside(around, own) : placeOver(around, own))
  }, [target, side])
  return createPortal(
    <div ref={box} className={css.hint} role="tooltip" style={place === undefined ? { visibility: 'hidden' } : place}>{children}</div>, document.body,
  )
}

/** What is pointed at, by its place in a row of things. */
export interface Pointed { readonly index: number; readonly target: Element }

/**
 * Follow what is pointed at or reached by the keyboard, until the page scrolls.
 * @returns it, and what tells of it.
 */
export function usePointed() {
  const [pointed, setPointed] = useState<Pointed>()
  const leave = useCallback((): void => { setPointed(undefined) }, [])
  const point = useCallback((index: number, target: Element): void => { setPointed({ index, target }) }, [])
  const isPointing = pointed !== undefined
  useEffect(() => {
    if (!isPointing) return
    window.addEventListener('scroll', leave, true)
    return () => { window.removeEventListener('scroll', leave, true) }
  }, [isPointing, leave])
  return { pointed, point, leave }
}
