// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_ATTRIBUTE, BAR_BUTTON_IDS, barMenuPoint, type BarLayout, type BarVisibility } from '../src/contract.ts'
import { DEFAULT_BAR_LAYOUT, EMPTY_ROW, type RegisteredBarButtons } from '../src/client/bar-layout.ts'
import { followBarInsets, insetsOf } from '../src/client/bar-insets.ts'

const { sessions, search, settings, zoom } = BAR_BUTTON_IDS

/** A value to follow, with a setter that tells its listeners. */
function source<T>(initial: T): HostObservable<T> & { set(next: T): void } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      value = next
      listeners.forEach((listener) => { listener() })
    },
  }
}

const ALL_REGISTERED: RegisteredBarButtons = new Map(Object.values(BAR_BUTTON_IDS).map(id => [id, { label: undefined, package: '@openatelier/shell' }]))
const WITH_SIDES: BarLayout = {
  top: { start: [sessions], end: [zoom] }, left: { start: [search], end: [] }, right: EMPTY_ROW,
  bottom: { start: [], end: [settings] },
}

describe('what the bars take of the window', () => {
  it('counts the top row always and a side or the bottom bar only while it has buttons, each cut 4 past its buttons', () => {
    // The lines (S11 1.3, owner 2026-12-19): the top row's buttons end at 34, a side bar's at 36 in from the edge, the
    // bottom bar's start 4 below its top edge; an edge without a bar cuts nothing.
    expect(insetsOf(DEFAULT_BAR_LAYOUT)).toEqual({
      top: 40, right: 44, bottom: 36, left: 0, clip: { top: 38, right: 40, bottom: 36, left: 0 },
    })
    expect(insetsOf(WITH_SIDES)).toEqual({ top: 40, right: 0, bottom: 36, left: 44, clip: { top: 38, right: 0, bottom: 36, left: 40 } })
  })

  it('follows the layout and the registered buttons, keeps the top row when hidden, and gives a new value only on a change', () => {
    const layout = source<BarLayout>(WITH_SIDES)
    const registered = source<RegisteredBarButtons>(ALL_REGISTERED)
    const visibility = source<BarVisibility>({ isHidden: false })
    const insets = followBarInsets({ layout, registered, visibility })
    const listener = vi.fn()
    insets.subscribe(listener)
    const first = insets.getSnapshot()
    expect(first).toEqual({ top: 40, right: 0, bottom: 36, left: 44, clip: { top: 38, right: 0, bottom: 36, left: 40 } })
    registered.set(new Map(ALL_REGISTERED))
    expect(insets.getSnapshot()).toBe(first)
    // A button not registered is not drawn, so its bar takes nothing.
    registered.set(new Map([...ALL_REGISTERED].filter(([id]) => id !== search)))
    expect(insets.getSnapshot()).toEqual({ top: 40, right: 0, bottom: 36, left: 0, clip: { top: 38, right: 0, bottom: 36, left: 0 } })
    registered.set(ALL_REGISTERED)
    // Hidden: only the top row is taken.
    visibility.set({ isHidden: true })
    expect(insets.getSnapshot()).toEqual({ top: 40, right: 0, bottom: 0, left: 0, clip: { top: 38, right: 0, bottom: 0, left: 0 } })
    layout.set(DEFAULT_BAR_LAYOUT)
    expect(listener).toHaveBeenCalledTimes(5)
  })
})

/** A bar with a button in each segment, every box set as the window would lay it out. */
function barWith(edge: string, boxes: { bar: Partial<DOMRect>; start: Partial<DOMRect>; end: Partial<DOMRect> }) {
  const segments = '<span data-segment="start"><button id="start"></button></span><span data-segment="end"><button id="end"></button></span>'
  document.body.innerHTML = `<div ${BAR_ATTRIBUTE}="${edge}">${segments}</div>`
  const boxOf = (part: Partial<DOMRect>) => () => ({ left: 0, top: 0, right: 0, bottom: 0, ...part }) as DOMRect
  const bar = document.querySelector<HTMLElement>(`[${BAR_ATTRIBUTE}]`)
  const start = document.querySelector<HTMLElement>('#start')
  const end = document.querySelector<HTMLElement>('#end')
  if (bar === null || start === null || end === null) throw new Error('bar not drawn')
  bar.getBoundingClientRect = boxOf(boxes.bar)
  start.getBoundingClientRect = boxOf(boxes.start)
  end.getBoundingClientRect = boxOf(boxes.end)
  return { start, end }
}

describe('where a menu from a bar button opens', () => {
  it('opens under the top row at the button\'s left, or ending at its right in the right segment', () => {
    const { start, end } = barWith('top', {
      bar: { left: 84, right: 1592, top: 0, bottom: 40 },
      start: { left: 100, right: 128, top: 6, bottom: 34 },
      end: { left: 1544, right: 1584, top: 8, bottom: 32 },
    })
    expect(barMenuPoint(start)).toEqual({ x: 100, y: 36, align: 'start' })
    expect(barMenuPoint(end)).toEqual({ x: 1584, y: 36, align: 'end' })
  })

  it('opens above the bottom bar, and beside a side bar into the canvas level with the button, its bottom with one at the bar\'s bottom', () => {
    const bottom = barWith('bottom', {
      bar: { left: 0, right: 1600, top: 964, bottom: 1000 }, start: { left: 8, right: 36 }, end: { left: 1564, right: 1592 },
    })
    expect(barMenuPoint(bottom.start)).toEqual({ x: 8, y: 968, align: 'start' })
    expect(barMenuPoint(bottom.end)).toEqual({ x: 1592, y: 968, align: 'end' })
    const left = barWith('left', {
      bar: { left: 0, right: 44, top: 40, bottom: 1000 }, start: { top: 48, bottom: 76 }, end: { top: 964, bottom: 992 },
    })
    expect(barMenuPoint(left.start)).toEqual({ x: 50, y: 44, align: 'start' })
    expect(barMenuPoint(left.end)).toEqual({ x: 50, y: 996, align: 'start' })
    const right = barWith('right', {
      bar: { left: 1556, right: 1600, top: 40, bottom: 1000 }, start: { top: 48, bottom: 76 }, end: { top: 964, bottom: 992 },
    })
    // The right bar's menus end 6 short of its inner edge, whatever their width.
    expect(barMenuPoint(right.start)).toEqual({ x: 1556 - 6, y: 44, align: 'end' })
    expect(barMenuPoint(right.end)).toEqual({ x: 1556 - 6, y: 996, align: 'end' })
  })
})
