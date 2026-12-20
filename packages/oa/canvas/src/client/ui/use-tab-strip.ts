/**
 * A card's tab strip in its header (卡片实现规格 4.3, 4.4): it keeps the selected tab in sight, and measures from the
 * page which ends fade, how many other tabs 「⌄ n」 counts, and whether the strip is too narrow even for its selected
 * tab. It is measured again whenever the header, the strip or a tab changes size, the strip scrolls, or the tabs change.
 * @module
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { cubicBezier } from '../../layout/camera-flight.ts'
import { DRAG_MS, isMotionReduced, slideTabs, tabElementIn, tabPlacesIn } from './drag-motion.ts'
import {
  FADE_WIDTH, fillsStrip, revealedScrollLeft, REVEAL_ROOM, SELECTED_TAB_LEAST_WIDTH, stripFades, unseenTabCount, type Span, type StripFades,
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
 * @param shown - the tab that will be selected on release, or the current selection.
 * @returns how the strip fits.
 */
function measure(strip: HTMLElement, grow: HTMLElement, tabsMore: HTMLElement | null, tabCount: number, shown: string): TabStripFit {
  // The room the strip could take is what it has now and what the blank has above its least width. While the strip is
  // out, 「⌄ n」 carries the selected tab's icon and takes more, so the measure never flips back and forth.
  const growLeast = Number.parseFloat(getComputedStyle(grow).minWidth) || 0
  const room = strip.offsetWidth + grow.offsetWidth - growLeast
  if (room < SELECTED_TAB_LEAST_WIDTH) return { fades: ALL_IN_SIGHT.fades, unseen: tabCount, isCrowdedOut: true }
  // Tabs that fit the room 「⌄ n」 would give back are all in sight: measured with it, it would cut the first tab and
  // count it, and so keep itself drawn after a closed tab left room for the rest (测试员 12-18).
  const isAllInRoom = strip.scrollWidth <= room + roomTakenBy(tabsMore)
  if (isAllInRoom) return ALL_IN_SIGHT
  const selected = strip.querySelector<HTMLElement>(`[data-tab="${shown}"]`)
    ?? strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  const isFilledBySelected = selected !== null && fillsStrip(selected.offsetWidth, strip.clientWidth)
  const fades = isFilledBySelected
    ? ALL_IN_SIGHT.fades
    : stripFades({ left: strip.scrollLeft, width: strip.clientWidth, contentWidth: strip.scrollWidth })
  const box = strip.getBoundingClientRect()
  const scale = strip.offsetWidth === 0 ? 1 : box.width / strip.offsetWidth
  const others = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')].filter(tab => tab !== selected)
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
  // A preview already revealed the survivor. Repeating the normal selection scroll would move the landing point.
  if (tab === null || tab.hasAttribute('data-oa-tab-merged')) return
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
  /** A drop that will only merge into existing tabs, with no insertion line. */
  readonly preview: string | undefined
  readonly moving: boolean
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
  const { tabKey, selected, picked, preview, moving } = state
  const shown = preview ?? selected
  const [fit, setFit] = useState<TabStripFit>(ALL_IN_SIGHT)
  useLayoutEffect(() => {
    const stripElement = strip.current
    if (stripElement !== null && !moving) revealSelected(stripElement, selected)
  }, [strip, tabKey, selected, picked, moving])
  useLayoutEffect(() => {
    const stripElement = strip.current
    const growElement = grow.current
    if (stripElement === null || growElement === null) {
      setFit(ALL_IN_SIGHT)
      return undefined
    }
    const tabCount = stripElement.querySelectorAll('[role="tab"]').length
    if (moving) return undefined
    let stripWidth = stripElement.clientWidth
    const update = (): void => {
      if (stripElement.clientWidth !== stripWidth) {
        stripWidth = stripElement.clientWidth
        if (preview === undefined) revealSelected(stripElement, selected)
      }
      const next = measure(stripElement, growElement, tabsMore.current, tabCount, shown)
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
  }, [strip, grow, tabsMore, tabKey, selected, shown, preview, moving])
  return fit
}

const mergeEase = cubicBezier([0.2, 0, 0, 1])

/** The same content and fades that decide whether 「⌄ n」 counts this tab decide whether to scroll. */
function mergeScroll(strip: HTMLElement, tab: HTMLElement): number {
  const left = strip.scrollLeft
  const width = strip.clientWidth
  const box = strip.getBoundingClientRect()
  const scale = box.width / strip.offsetWidth
  const fades = stripFades({ left, width, contentWidth: strip.scrollWidth })
  const content = contentSpanOf(tab)
  if (unseenTabCount(box, fades, scale, [content]) === 0) return left
  const inset = FADE_WIDTH.left - (content.left - tab.getBoundingClientRect().left) / scale
  const next = content.left < box.left + FADE_WIDTH.left * scale
    ? tab.offsetLeft - Math.max(inset, REVEAL_ROOM.left)
    : tab.offsetLeft + tab.offsetWidth + REVEAL_ROOM.right - width
  return Math.max(0, Math.min(next, strip.scrollWidth - width))
}

/**
 * Finish a reveal if the pointer was released before its last frame.
 * @param card - the target card.
 * @param id - the tab that will be selected.
 * @returns the tab, unless it is folded away or the strip is hidden.
 */
export function showMergeTab(card: HTMLElement, id: string): HTMLElement | undefined {
  const tab = tabElementIn(card, id)
  const strip = tab?.parentElement
  if (!tab || !strip || strip.clientWidth === 0) return undefined
  strip.scrollLeft = mergeScroll(strip, tab)
  return tab
}

function scrollStrip(strip: HTMLElement, to: number, duration: number) {
  const from = strip.scrollLeft
  const view = strip.ownerDocument.defaultView
  if (from === to) return undefined
  if (!view || isMotionReduced(view)) {
    strip.scrollLeft = to
    return undefined
  }
  const start = view.performance.now()
  const step = (now: number) => {
    const progress = Math.max(0, Math.min(1, (now - start) / duration))
    strip.scrollLeft = from + (to - from) * mergeEase(progress)
    if (progress < 1) frame = view.requestAnimationFrame(step)
  }
  let frame = view.requestAnimationFrame(step)
  return () => { view.cancelAnimationFrame(frame) }
}

/** Selection can swap an icon tab with a wide one. Keep their widths until the chip fades, then slide them apart. */
function holdWidths(strip: HTMLElement, widths: Map<HTMLElement, string>, finish: (slide: boolean) => void) {
  const view = strip.ownerDocument.defaultView
  if (!view || isMotionReduced(view)) return undefined
  const locks: Animation[] = []
  for (const [tab, width] of widths) {
    if (!tab.isConnected) continue
    const size = { minWidth: width, maxWidth: width }
    locks.push(tab.animate([size, size], { duration: DRAG_MS.fly, fill: 'backwards' }))
  }
  const first = locks[0]
  if (!first) return undefined
  const motion = view.matchMedia('(prefers-reduced-motion: reduce)')
  const release = () => {
    first.onfinish = null
    for (const lock of locks) lock.cancel()
    view.removeEventListener('pointerdown', interrupt, true)
    motion.removeEventListener('change', interrupt)
  }
  const interrupt = () => {
    release()
    finish(false)
  }
  first.onfinish = () => {
    release()
    finish(true)
  }
  view.addEventListener('pointerdown', interrupt, true)
  motion.addEventListener('change', interrupt)
  return release
}

/**
 * Keep the header's selection and geometry until the chip arrives, independently of the live card content.
 * @param strip - the header's tab list.
 * @param more - the button carrying the selection when the strip is hidden.
 * @param preview - the survivor of an all-merged drop.
 * @param landing - whether this card has just received the drop.
 * @returns the former selection during flight and whether to defer measuring the strip.
 */
export function useMergeReveal(strip: TabStripParts['strip'], more: TabStripParts['tabsMore'], preview: string | undefined, landing: boolean) {
  const original = useRef<{ left: number; widths: Map<HTMLElement, string> } | undefined>(undefined)
  const [selection, setSelection] = useState<string>()
  const [slide, setSlide] = useState<ReturnType<typeof tabPlacesIn>>()
  const held = landing && preview === undefined ? selection : undefined
  useLayoutEffect(() => {
    const element = strip.current
    const before = original.current
    original.current = undefined
    if (!element) return undefined
    if (preview !== undefined) {
      setSelection(element.querySelector<HTMLElement>('[aria-selected="true"]')?.dataset.tab)
      const widths = new Map<HTMLElement, string>()
      original.current = { left: element.scrollLeft, widths }
      if (element.clientWidth === 0) {
        if (more.current) widths.set(more.current, getComputedStyle(more.current).width)
        return undefined
      }
      for (const item of element.querySelectorAll<HTMLElement>('[role="tab"]')) widths.set(item, getComputedStyle(item).width)
      const tab = tabElementIn(element, preview)
      if (tab) return scrollStrip(element, mergeScroll(element, tab), DRAG_MS.reveal)
      return undefined
    }
    if (before && landing) {
      const places = tabPlacesIn(element)
      const cancel = holdWidths(element, before.widths, (animate) => {
        if (animate) setSlide(places)
        setSelection(undefined)
      })
      if (cancel) return cancel
    }
    setSelection(undefined)
    if (before) return scrollStrip(element, before.left, DRAG_MS.restoreStrip)
    return undefined
  }, [strip, more, preview, landing])
  useLayoutEffect(() => {
    if (!slide || !strip.current) return undefined
    const animations = slideTabs(strip.current, slide, { duration: DRAG_MS.tabIn, delay: 0 })
    let active = true
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (active) setSlide(undefined)
    })
    return () => { active = false }
  }, [strip, slide])
  return { held, moving: held !== undefined || slide !== undefined }
}
