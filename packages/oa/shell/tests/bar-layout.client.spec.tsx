// @vitest-environment jsdom
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, vi } from 'vitest'
import type { ContextMenus, MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_BUTTON_IDS, type BarArrangement, type BarArrangementSource, type BarLayout } from '../src/contract.ts'
import { BarArrangementStore, TOGGLE_BARS_COMMAND } from '../src/client/bar-arrangement.ts'
import { DEFAULT_BAR_LAYOUT, placedLayout, spotOf, withButtonAt, withoutButton } from '../src/client/bar-layout.ts'
import { BAR_BUTTON_MENU_TARGET, BAR_MENU_TARGET, barControls, registerBarMenus } from '../src/client/bar-menus.ts'
import { edgeAt, spotOnBar } from '../src/client/Bars.tsx'
import type { ShellLocaleKey } from '../src/client/locales.ts'

const { sessions, minimap, search, notifications, settings, zoom } = BAR_BUTTON_IDS
const WINDOW = { width: 1440, height: 900 }

/** The copy as its keys, so the tests read which text each part shows. */
const t = ((key: string, vars?: Record<string, string>) => vars === undefined ? key : `${key}${JSON.stringify(vars)}`) as Translate<ShellLocaleKey>

/** Every built-in button on the top row, the canvas-wide ones left and the window ones right. */
const TOP_ONLY: BarLayout = {
  top: { start: [sessions, minimap, search], end: [notifications, settings, zoom] },
  left: { start: [], end: [] }, right: { start: [], end: [] }, bottom: { start: [], end: [] },
}

/** A canvas's bars as its model would keep them: what the shell sends is what it reads back. */
function canvasBars(initial: BarArrangement = { layout: undefined, isHidden: false }) {
  let arrangement = initial
  let openDesign: (() => void) | undefined
  const listeners = new Set<() => void>()
  const source = {
    currentCanvas: createSnapshotStore('first'),
    openDesign: { getSnapshot: () => openDesign, subscribe: () => () => {} },
    offerDesign: (open: (() => void) | undefined) => { openDesign = open },
    getSnapshot: () => arrangement,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setLayout: vi.fn((layout: BarLayout | undefined) => { source.set({ ...arrangement, layout }) }),
    setHidden: vi.fn((isHidden: boolean) => { source.set({ ...arrangement, isHidden }) }),
    set: (next) => {
      arrangement = next
      for (const listener of listeners) listener()
    },
  } satisfies BarArrangementSource & { set: (next: BarArrangement) => void; offerDesign: (open: (() => void) | undefined) => void }
  return source
}

const NOTHING = { top: 0, right: 0, bottom: 0, left: 0 }
const noInsets = () => ({ ...NOTHING, clip: NOTHING })

/** The shell's view with a canvas's bars provided. */
function providedStore(initial?: BarArrangement) {
  const source = canvasBars(initial)
  const store = new BarArrangementStore({ layout: undefined, isHidden: false }, noInsets)
  store.provide(source)
  return { store, source }
}

it('keeps a missing kind in the saved row and puts it back between its neighbours on registration', () => {
  const id = 'kind:fixture:note'
  const layout = { ...TOP_ONLY, top: { start: [sessions, id, search], end: [] } }
  const button = (label: string) => ({ label, package: '@openatelier/canvas' })
  const registered = new Map([[sessions as string, button('Sessions')], [search, button('Search')]])
  expect(placedLayout(layout, registered).top.start).toEqual([sessions, search])
  registered.set(id, button('Note'))
  expect(placedLayout(layout, registered).top.start).toEqual([sessions, id, search])
})

describe('the system default (S11 1.1, 主人 12-18、12-19)', () => {
  it('puts settings then notifications on the right bar and the zoom last on the bottom bar, nothing on the top bar', () => {
    expect(DEFAULT_BAR_LAYOUT).toEqual({
      top: { start: [], end: [] }, left: { start: [], end: [] },
      right: { start: [settings, notifications], end: [] }, bottom: { start: [], end: [zoom] },
    })
    // Sessions, new session and the search are on no bar.
    expect([sessions, minimap, search].map(id => spotOf(DEFAULT_BAR_LAYOUT, id))).toEqual([undefined, undefined, undefined])
  })

  it('puts the search, like any button, at whichever end the menu\'s 移到 names', () => {
    expect(withButtonAt(DEFAULT_BAR_LAYOUT, search, { edge: 'left', segment: 'end', index: Infinity }).left).toEqual({ start: [], end: [search] })
    expect(withButtonAt(DEFAULT_BAR_LAYOUT, search, { edge: 'top', segment: 'end', index: 0 }).top).toEqual({ start: [], end: [search] })
  })
})

describe('moving buttons in the layout', () => {
  it('puts a button at a spot counted once it has left its old one, and past the end last', () => {
    const moved = withButtonAt(TOP_ONLY, sessions, { edge: 'top', segment: 'start', index: 2 })
    expect(moved.top.start).toEqual([minimap, search, sessions])
    const last = withButtonAt(TOP_ONLY, zoom, { edge: 'left', segment: 'end', index: 99 })
    expect(last.left).toEqual({ start: [], end: [zoom] })
    expect(last.top.end).toEqual([notifications, settings])
    expect(withoutButton(TOP_ONLY, search).top.start).toEqual([sessions, minimap])
  })
})

describe('the shown canvas\'s bars', () => {
  it('draws what the window booted with until the canvas provides its bars, then follows them', () => {
    const booted = { layout: TOP_ONLY, isHidden: true }
    const store = new BarArrangementStore(booted, noInsets)
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
    expect(store.visibility.getSnapshot()).toEqual({ isHidden: true })
    // Nowhere to keep a change yet: nothing changes.
    store.place(search, { edge: 'left', segment: 'start', index: 0 })
    store.toggleHidden()
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
    const listener = vi.fn()
    store.layout.subscribe(listener)
    const source = canvasBars()
    store.provide(source)
    // A canvas without bars of its own, while the user set no default either, has what the software comes with, shown.
    expect(store.layout.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    expect(store.visibility.getSnapshot()).toEqual({ isHidden: false })
    expect(listener).toHaveBeenCalledOnce()
    // Another canvas shown: its bars.
    source.set({ layout: TOP_ONLY, isHidden: false })
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
  })

  it('sends every change to the canvas and draws it as the canvas keeps it', () => {
    const { store, source } = providedStore({ layout: TOP_ONLY, isHidden: false })
    store.place(search, { edge: 'left', segment: 'start', index: 0 })
    expect(store.layout.getSnapshot().left.start).toEqual([search])
    store.place(zoom, undefined)
    expect(spotOf(store.layout.getSnapshot(), zoom)).toBeUndefined()
    store.toggleHidden()
    expect(store.visibility.getSnapshot().isHidden).toBe(true)
    expect(source.setHidden).toHaveBeenCalledWith(true)
    // 「恢复成默认」: the canvas follows the default again.
    store.reset()
    expect(source.setLayout).toHaveBeenLastCalledWith(undefined)
    expect(store.layout.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
  })

  it('follows the newest source, and an older one given back leaves it', () => {
    const store = new BarArrangementStore({ layout: undefined, isHidden: false }, noInsets)
    const older = canvasBars({ layout: TOP_ONLY, isHidden: false })
    const releaseOlder = store.provide(older)
    const newer = canvasBars({ layout: undefined, isHidden: true })
    store.provide(newer)
    releaseOlder()
    older.set({ layout: TOP_ONLY, isHidden: false })
    expect(store.visibility.getSnapshot().isHidden).toBe(true)
    store.toggleHidden()
    expect(newer.setHidden).toHaveBeenCalledWith(false)
    expect(older.setHidden).not.toHaveBeenCalled()
  })
})

describe('where a dragged button would go', () => {
  it('finds the edge on or near its bar, and none over the canvas', () => {
    expect(edgeAt({ x: 700, y: 20 }, WINDOW)).toBe('top')
    expect(edgeAt({ x: 700, y: 60 }, WINDOW)).toBe('top')
    expect(edgeAt({ x: 700, y: 850 }, WINDOW)).toBe('bottom')
    expect(edgeAt({ x: 30, y: 400 }, WINDOW)).toBe('left')
    expect(edgeAt({ x: 1400, y: 400 }, WINDOW)).toBe('right')
    expect(edgeAt({ x: 700, y: 400 }, WINDOW)).toBeUndefined()
  })

  it('gives each bar its own corner where two meet, and off the bars the nearer one (S11 1.4 第 1 条)', () => {
    const { width, height } = WINDOW
    // The first button of a side bar is within the top row's reach, and on its own bar.
    expect(edgeAt({ x: width - 22, y: 54 }, WINDOW)).toBe('right')
    expect(edgeAt({ x: 22, y: 54 }, WINDOW)).toBe('left')
    // The top row's right end and the bottom bar's ends stay theirs.
    expect(edgeAt({ x: width - 22, y: 20 }, WINDOW)).toBe('top')
    expect(edgeAt({ x: width - 22, y: height - 18 }, WINDOW)).toBe('bottom')
    expect(edgeAt({ x: 22, y: height - 18 }, WINDOW)).toBe('bottom')
    // The last button of a side bar is within the bottom bar's reach, and on its own bar.
    expect(edgeAt({ x: width - 22, y: height - 50 }, WINDOW)).toBe('right')
    // Inside the corner, off both bars, the nearer bar's reach wins.
    expect(edgeAt({ x: width - 60, y: 50 }, WINDOW)).toBe('top')
    expect(edgeAt({ x: width - 50, y: 60 }, WINDOW)).toBe('right')
  })

  it('picks the end on the pointer side of the middle, after the buttons it has passed', () => {
    const middles = { start: [100, 130, 160], end: [1340, 1370] }
    expect(spotOnBar('top', { x: 140, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'start', index: 2 })
    expect(spotOnBar('top', { x: 1300, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'end', index: 0 })
    expect(spotOnBar('left', { x: 20, y: 700 }, WINDOW, { start: [60], end: [] })).toEqual({ edge: 'left', segment: 'end', index: 0 })
    expect(spotOnBar('left', { x: 20, y: 90 }, WINDOW, { start: [60], end: [] })).toEqual({ edge: 'left', segment: 'start', index: 1 })
  })

  it('puts the search over the top bar\'s middle at an end, as any other button (S11 1.2)', () => {
    const middles = { start: [], end: [] }
    expect(spotOnBar('top', { x: 700, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'start', index: 0 })
    expect(spotOnBar('top', { x: 740, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'end', index: 0 })
  })
})

describe('the bar menus', () => {
  function registered() {
    const resolvers = new Map<string, (value: object) => ReturnType<MenuContribution<typeof BAR_MENU_TARGET>['resolve']>>()
    const menus: Pick<ContextMenus, 'register'> = {
      register: (contribution) => {
        resolvers.set(contribution.target, value => contribution.resolve(value as never, new AbortController().signal))
        return () => {}
      },
    }
    const { store, source } = providedStore({ layout: TOP_ONLY, isHidden: false })
    const openDesign = vi.fn()
    source.offerDesign(openDesign)
    registerBarMenus(menus, store, t)
    const resolve = (kind: string, value: object) => resolvers.get(kind)?.(value) as readonly MenuAction[]
    return { store, source, openDesign, resolve }
  }
  const outline = (items: readonly MenuAction[]) => items.map(item => ({
    label: item.label,
    ...item.separatorBefore === true ? { separatorBefore: true } : {},
    ...item.children ? { children: item.children.map(child => child.label) } : {},
  }))

  it('offers moving to one of the eight places, taking it off, designing the canvas, the default and hiding the bars', () => {
    const { store, openDesign, resolve } = registered()
    const items = resolve(BAR_BUTTON_MENU_TARGET, { id: search })
    expect(outline(items)).toEqual([
      { label: 'bar.moveTo', children: ['top', 'left', 'right', 'bottom'].flatMap(edge => [`bar.place.${edge}.start`, `bar.place.${edge}.end`]) },
      { label: 'bar.remove' },
      { label: 'bar.design…', separatorBefore: true },
      { label: 'bar.reset' },
      { label: 'bar.hide' },
    ])
    // The item shows its key from the shell's command.
    expect(items[4]?.commandId).toBe(TOGGLE_BARS_COMMAND)
    // Where the button is now is the checked one of the eight, and picking it again leaves it at its place there.
    expect(items[0]?.children?.map(child => child.checked)).toEqual([true, ...Array.from({ length: 7 }, () => false)])
    void resolve(BAR_BUTTON_MENU_TARGET, { id: sessions })[0]?.children?.[0]?.run?.()
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
    void items[0]?.children?.[3]?.run?.()
    expect(store.layout.getSnapshot().left).toEqual({ start: [], end: [search] })
    void resolve(BAR_BUTTON_MENU_TARGET, { id: search })[1]?.run?.()
    expect(spotOf(store.layout.getSnapshot(), search)).toBeUndefined()
    void items[2]?.run?.()
    expect(openDesign).toHaveBeenCalledOnce()
    void items[3]?.run?.()
    expect(store.layout.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    void items[4]?.run?.()
    expect(store.visibility.getSnapshot().isHidden).toBe(true)
  })

  it('offers on a bar only designing, the default and hiding, without a line above, and no designing without a page for it', () => {
    const { source, resolve } = registered()
    expect(outline(resolve(BAR_MENU_TARGET, { edge: 'left' })))
      .toEqual([{ label: 'bar.design…' }, { label: 'bar.reset' }, { label: 'bar.hide' }])
    source.offerDesign(undefined)
    expect(outline(resolve(BAR_MENU_TARGET, { edge: 'left' }))).toEqual([{ label: 'bar.reset' }, { label: 'bar.hide' }])
  })

  it('shows the bars again from the same item while they are hidden', () => {
    const { store, resolve } = registered()
    store.toggleHidden()
    const item = resolve(BAR_MENU_TARGET, { edge: 'left' }).at(-1)
    expect(item?.label).toBe('bar.show')
    void item?.run?.()
    expect(store.visibility.getSnapshot().isHidden).toBe(false)
  })

  it('gives the canvas\'s blank space 「显示边栏 / 隐藏边栏」 and 「画布设计…」 under the same names (S11 1.4 第 9 条)', () => {
    const { store, source } = providedStore()
    const openDesign = vi.fn()
    source.offerDesign(openDesign)
    const controls = barControls(store, t)
    expect(controls.menuItems().map(item => [item.label, item.commandId])).toEqual([['bar.hide', TOGGLE_BARS_COMMAND], ['bar.design…', undefined]])
    void controls.menuItems()[0]?.run?.()
    expect(controls.menuItems()[0]?.label).toBe('bar.show')
    void controls.menuItems()[1]?.run?.()
    expect(openDesign).toHaveBeenCalledOnce()
    expect(controls.designName()).toBe('bar.design')
  })
})
