/** Drawing only what is near what the user sees, however long a list is. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

/** Where the settings scroll. */
const SCROLLER = '[data-oa-settings-page]'
/** Tiles further than this from what is seen are not kept. */
const KEPT_AROUND = '200% 0px'
/** The next lot comes when the end of the list is this near. */
const NEAR_END = '0px 0px 400px 0px'

/** Whether an element is near what is seen of the page it is in. */
function useNearness(target: RefObject<HTMLElement | null>, margin: string, onChange: (isNear: boolean) => void): void {
  const latest = useRef(onChange)
  useLayoutEffect(() => { latest.current = onChange })
  useEffect(() => {
    const element = target.current
    if (element === null) return
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1)
      if (entry !== undefined) latest.current(entry.isIntersecting)
    }, { root: element.closest(SCROLLER), rootMargin: margin })
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [target, margin])
}

/**
 * Hold the place of a tile; what is in it is drawn only while it is near what is seen.
 * @param props - the class of the place and the tile.
 * @returns the place.
 */
export function LazyTile({ className, children }: { readonly className: string | undefined; readonly children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null)
  const [emptyHeight, setEmptyHeight] = useState<number>()
  useNearness(place, KEPT_AROUND, (isNear) => {
    const element = place.current
    // The keyboard is not taken away from under the user.
    if (element === null || element.contains(document.activeElement)) return
    setEmptyHeight(before => isNear ? undefined : before ?? element.offsetHeight)
  })
  return <div ref={place} className={className} style={emptyHeight === undefined ? undefined : { height: emptyHeight }}>
    {emptyHeight === undefined && children}
  </div>
}

/**
 * Stand at the end of what is listed and ask for more when it comes near.
 * @param props - what asks for the next lot, and what is shown meanwhile.
 * @returns the end.
 */
export function ListEnd({ onNear, children }: { readonly onNear: () => void; readonly children: ReactNode }) {
  const end = useRef<HTMLDivElement>(null)
  useNearness(end, NEAR_END, (isNear) => { if (isNear) onNear() })
  return <div ref={end} aria-hidden="true">{children}</div>
}
