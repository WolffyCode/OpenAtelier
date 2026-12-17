/**
 * A card's tab strip in its header (卡片实现规格 4.3, 4.4): it keeps the selected tab in sight, and measures from the
 * page which ends fade, how many other tabs 「⌄ n」 counts, and whether the strip is too narrow even for its selected
 * tab. It is measured again whenever the header, the strip or a tab changes size, the strip scrolls, or the tabs change.
 * @module
 */
import { useLayoutEffect, useState, type RefObject } from 'react'
import {
  fillsStrip, revealedScrollLeft, SELECTED_TAB_LEAST_WIDTH, stripFades, unseenTabCount, type Span, type StripFades,
} from './tab-strip.ts'

/** How the strip fits. */
export interface TabStripFit {
  readonly fades: StripFades
  /** How many other tabs are out of sight: the number 「⌄ n」 shows; none hides it. */
  readonly unseen: number
  /** Too narrow for the selected tab: the strip leaves the header and every tab is in 「⌄ n」. */
  readonly isCrowdedOut: boolean
}

const ALL_IN_SIGHT: TabStripFit = { fades: { left: false, right: false }, unseen: 0, isCrowdedOut: false }

/**
 * What of an unselected tab must show to count as seen: everything but its ×, which is drawn only under the pointer
 * (卡片实现规格 4.3), so pointing at it never changes the count.
 * @param tab - the tab element.
 * @returns its content span on the screen.
 */
function contentSpanOf(tab: HTMLElement): Span {
  const parts = [...tab.children].filter(part => !(part instanceof HTMLButtonElement) && part.getClientRects().length > 0)
  const boxes = parts.map(part => part.getBoundingClientRect())
  if (boxes.length === 0) {
    const whole = tab.getBoundingClientRect()
    return { left: whole.left, right: whole.right }
  }
  return { left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)) }
}

/** The parts of a card's header the strip is measured with. */
export interface TabStripParts {
  readonly strip: RefObject<HTMLElement | null>
  /** The header's blank after the strip. */
  readonly grow: RefObject<HTMLElement | null>
  /** 「⌄ n」; none while it is not drawn. */
  readonly tabsMore: RefObject<HTMLElement | null>
}

/**
 * The room 「⌄ n」 takes from the strip while it shows: its width and the header's gap before it.
 * @param tabsMore - 「⌄ n」, if drawn.
 * @returns the room; none when it is not drawn.
 */
function roomTakenBy(tabsMore: HTMLElement | null): number {
  if (tabsMore === null) return 0
  const header = tabsMore.parentElement
  const gap = header === null ? 0 : Number.parseFloat(getComputedStyle(header).columnGap) || 0
  return tabsMore.offsetWidth + gap
}

/**
 * @param strip - the strip element.
 * @param grow - the header's blank after it.
 * @param tabsMore - 「⌄ n」, if drawn.
 * @param tabCount - how many tabs the card has.
 * @returns how the strip fits.
 */
function measure(strip: HTMLElement, grow: HTMLElement, tabsMore: HTMLElement | null, tabCount: number): TabStripFit {
  // The room the strip could take is what it has now and what the blank has above its least width. While the strip is
  // out, 「⌄ n」 carries the selected tab's icon and takes more, so the measure never flips back and forth.
  const growLeast = Number.parseFloat(getComputedStyle(grow).minWidth) || 0
  const room = strip.offsetWidth + grow.offsetWidth - growLeast
  if (room < SELECTED_TAB_LEAST_WIDTH) return { fades: ALL_IN_SIGHT.fades, unseen: tabCount, isCrowdedOut: true }
  // Tabs that fit the room 「⌄ n」 would give back are all in sight: measured with it, it would cut the first tab and
  // count it, and so keep itself drawn after a closed tab left room for the rest (测试员 12-18).
  const isAllInRoom = strip.scrollWidth <= room + roomTakenBy(tabsMore)
  if (isAllInRoom) return ALL_IN_SIGHT
  const selected = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  const isFilledBySelected = selected !== null && fillsStrip(selected.offsetWidth, strip.clientWidth)
  const fades = isFilledBySelected
    ? ALL_IN_SIGHT.fades
    : stripFades({ left: strip.scrollLeft, width: strip.clientWidth, contentWidth: strip.scrollWidth })
  const box = strip.getBoundingClientRect()
  const scale = strip.offsetWidth === 0 ? 1 : box.width / strip.offsetWidth
  const others = [...strip.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="false"]')]
  const unseen = unseenTabCount({ left: box.left, right: box.right }, fades, scale, others.map(contentSpanOf))
  return { fades, unseen, isCrowdedOut: false }
}

/**
 * @param left - one fit.
 * @param right - another.
 * @returns whether they draw the same.
 */
function isSameFit(left: TabStripFit, right: TabStripFit): boolean {
  return left.unseen === right.unseen && left.isCrowdedOut === right.isCrowdedOut
    && left.fades.left === right.fades.left && left.fades.right === right.fades.right
}

/**
 * Scroll the strip so the selected tab shows with room around it.
 * @param strip - the strip element.
 * @param selected - the selected tab's id.
 */
function revealSelected(strip: HTMLElement, selected: string): void {
  const tab = strip.querySelector<HTMLElement>(`[data-tab="${selected}"]`)
  if (tab === null) return
  strip.scrollLeft = revealedScrollLeft({
    scrollLeft: strip.scrollLeft, width: strip.clientWidth, tabLeft: tab.offsetLeft, tabWidth: tab.offsetWidth,
  })
}

/** What the strip shows: its tabs in order, the selected one, and the last pick from 「⌄ n」. */
export interface TabStripState {
  /** Changes whenever the tabs or their order change. */
  readonly tabKey: string
  readonly selected: string
  /** A new value each time a tab of this card is picked from 「⌄ n」; it scrolls into sight even if shown already. */
  readonly picked: object | undefined
}

/**
 * Keep the selected tab in sight and follow how the strip fits its header. The selected tab scrolls into sight when it
 * changes, a tab comes or goes, it is picked from 「⌄ n」, or the strip changes width; a wheel may scroll it away.
 * @param parts - the strip (none while the card has one tab), the blank after it and 「⌄ n」.
 * @param state - what the strip shows.
 * @returns how the strip fits.
 */
export function useTabStrip(parts: TabStripParts, state: TabStripState): TabStripFit {
  const { strip, grow, tabsMore } = parts
  const { tabKey, selected, picked } = state
  const [fit, setFit] = useState<TabStripFit>(ALL_IN_SIGHT)
  useLayoutEffect(() => {
    const stripElement = strip.current
    if (stripElement !== null) revealSelected(stripElement, selected)
  }, [strip, tabKey, selected, picked])
  useLayoutEffect(() => {
    const stripElement = strip.current
    const growElement = grow.current
    if (stripElement === null || growElement === null) {
      setFit(ALL_IN_SIGHT)
      return undefined
    }
    const tabCount = stripElement.querySelectorAll('[role="tab"]').length
    let stripWidth = stripElement.clientWidth
    const update = (): void => {
      if (stripElement.clientWidth !== stripWidth) {
        stripWidth = stripElement.clientWidth
        revealSelected(stripElement, selected)
      }
      const next = measure(stripElement, growElement, tabsMore.current, tabCount)
      setFit(previous => isSameFit(previous, next) ? previous : next)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(stripElement)
    observer.observe(growElement)
    for (const tab of stripElement.querySelectorAll('[role="tab"]')) observer.observe(tab)
    stripElement.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      stripElement.removeEventListener('scroll', update)
    }
  }, [strip, grow, tabsMore, tabKey, selected])
  return fit
}
