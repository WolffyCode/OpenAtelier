/** Which group of a long list stands at the top of what is scrolled into sight, and going to one. */
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ShownGroupId } from './shortcuts-model.ts'

/** How far under the top of the scroller a group counts as reached: the search row that stays there, and a little. */
const REACHED_PX = 90

/** @returns the element the list scrolls in. */
function scrollerOf(list: HTMLElement): HTMLElement | undefined {
  for (let at = list.parentElement; at !== null; at = at.parentElement) {
    if (/\b(?:auto|scroll)\b/.test(getComputedStyle(at).overflowY)) return at
  }
  return undefined
}

function groupInSight(list: HTMLElement, scroller: HTMLElement): string | undefined {
  const sections = [...list.children].filter(section => section instanceof HTMLElement)
  const isAtEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
  const line = scroller.getBoundingClientRect().top + REACHED_PX
  const reached = isAtEnd ? sections.at(-1) : sections.findLast(section => section.getBoundingClientRect().top <= line)
  return (reached ?? sections[0])?.dataset.oaShortcutGroup
}

/**
 * Follow the scrolling of a list of groups.
 * @param list - holds one section per group, each with its id in `data-oa-shortcut-group`.
 * @param groups - the groups listed now.
 * @returns the group in sight, and going to a group.
 */
export function useShownGroup(list: RefObject<HTMLElement | null>, groups: readonly ShownGroupId[]): {
  readonly shownGroup: ShownGroupId | undefined
  readonly goTo: (group: ShownGroupId) => void
} {
  const [inSight, setInSight] = useState<string>()
  /** The list was scrolled by going to a group, which stays the shown one even where it cannot reach the top. */
  const isGoing = useRef(false)
  useEffect(() => {
    const element = list.current
    const scroller = element === null ? undefined : scrollerOf(element)
    if (element === null || scroller === undefined) return
    const onScroll = (): void => {
      if (isGoing.current) isGoing.current = false
      else setInSight(groupInSight(element, scroller))
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => { scroller.removeEventListener('scroll', onScroll) }
  }, [list])
  const goTo = (group: ShownGroupId): void => {
    const element = list.current
    const section = element?.querySelector(`[data-oa-shortcut-group="${group}"]`)
    if (element == null || section == null) return
    const scroller = scrollerOf(element)
    const before = scroller?.scrollTop
    section.scrollIntoView({ block: 'start' })
    isGoing.current = scroller?.scrollTop !== before
    setInSight(group)
  }
  return { shownGroup: groups.find(group => group === inSight) ?? groups[0], goTo }
}
