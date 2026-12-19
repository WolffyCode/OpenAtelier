// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContextMenus, MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_BUTTON_IDS, type BarArrangement, type BarArrangementSource, type BarLayout } from '../src/contract.ts'
import { BarArrangementStore, TOGGLE_BARS_COMMAND } from '../src/client/bar-arrangement.ts'
import { DEFAULT_BAR_LAYOUT, movedToEdge, spotOf, withButtonAt, withoutButton } from '../src/client/bar-layout.ts'
import { BAR_BUTTON_MENU_TARGET, BAR_MENU_TARGET, barControls, registerBarMenus } from '../src/client/bar-menus.ts'
import { edgeAt, spotOnBar } from '../src/client/Bars.tsx'
import { BarChooser } from '../src/client/BarChooser.tsx'
import { en, zh, type ShellLocaleKey } from '../src/client/locales.ts'

const { sessions, newSession, search, notifications, settings, zoom } = BAR_BUTTON_IDS
const WINDOW = { width: 1440, height: 900 }

/** The copy as its keys, so the tests read which text each part shows. */
const t = ((key: string, vars?: Record<string, string>) => vars === undefined ? key : `${key}${JSON.stringify(vars)}`) as Translate<ShellLocaleKey>

/** Every built-in button on the top row, the canvas-wide ones left and the window ones right. */
const TOP_ONLY: BarLayout = {
  top: { start: [sessions, newSession, search], centre: [], end: [notifications, settings, zoom] },
  left: { start: [], centre: [], end: [] }, right: { start: [], centre: [], end: [] }, bottom: { start: [], centre: [], end: [] },
}

/** A canvas's bars as its model would keep them: what the shell sends is what it reads back. */
function canvasBars(initial: BarArrangement = { layout: undefined, isHidden: false }) {
  let arrangement = initial
  const listeners = new Set<() => void>()
  const source: BarArrangementSource & { set: (next: BarArrangement) => void } = {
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
  }
  return source
}

/** The shell's view with a canvas's bars provided. */
function providedStore(initial?: BarArrangement) {
  const source = canvasBars(initial)
  const store = new BarArrangementStore({ layout: undefined, isHidden: false })
  store.provide(source)
  return { store, source }
}

afterEach(cleanup)

describe('the system default (S11 1.1, 主人 12-18)', () => {
  it('puts the search in the top bar\'s centre, settings then notifications on the right bar, the zoom last on the bottom bar', () => {
    expect(DEFAULT_BAR_LAYOUT).toEqual({
      top: { start: [], centre: [search], end: [] }, left: { start: [], centre: [], end: [] },
      right: { start: [settings, notifications], centre: [], end: [] }, bottom: { start: [], centre: [], end: [zoom] },
    })
    // Sessions and new session are on no bar.
    expect([spotOf(DEFAULT_BAR_LAYOUT, sessions), spotOf(DEFAULT_BAR_LAYOUT, newSession)]).toEqual([undefined, undefined])
  })

  it('takes only the search into the top bar\'s centre: the menu\'s 移到顶栏 goes there, and out of it to an end', () => {
    const away = movedToEdge(DEFAULT_BAR_LAYOUT, search, 'left')
    expect(away.top.centre).toEqual([])
    expect(away.left.start).toEqual([search])
    expect(movedToEdge(away, search, 'top').top).toEqual({ start: [], centre: [search], end: [] })
    expect(withButtonAt(DEFAULT_BAR_LAYOUT, settings, { edge: 'top', segment: 'centre', index: 0 })).toBe(DEFAULT_BAR_LAYOUT)
    expect(withButtonAt(away, search, { edge: 'left', segment: 'centre', index: 0 })).toBe(away)
    expect(withButtonAt(DEFAULT_BAR_LAYOUT, search, { edge: 'top', segment: 'end', index: 0 }).top).toEqual({ start: [], centre: [], end: [search] })
  })
})

describe('moving buttons in the layout', () => {
  it('puts a button at a spot counted once it has left its old one, and past the end last', () => {
    const moved = withButtonAt(TOP_ONLY, sessions, { edge: 'top', segment: 'start', index: 2 })
    expect(moved.top.start).toEqual([newSession, search, sessions])
    const last = withButtonAt(TOP_ONLY, zoom, { edge: 'left', segment: 'end', index: 99 })
    expect(last.left).toEqual({ start: [], centre: [], end: [zoom] })
    expect(last.top.end).toEqual([notifications, settings])
    expect(withoutButton(TOP_ONLY, search).top.start).toEqual([sessions, newSession])
  })

  it('moves to another bar the way the menu does: same end across, the start of a side bar', () => {
    const toBottom = movedToEdge(TOP_ONLY, settings, 'bottom')
    expect(toBottom.bottom).toEqual({ start: [], centre: [], end: [settings] })
    const toLeft = movedToEdge(toBottom, sessions, 'left')
    expect(toLeft.left).toEqual({ start: [sessions], centre: [], end: [] })
    // From a side bar there is no left or right end to keep: it goes to the start.
    expect(movedToEdge(toLeft, sessions, 'top').top.start).toEqual([newSession, search, sessions])
    expect(movedToEdge(TOP_ONLY, sessions, 'top')).toBe(TOP_ONLY)
    expect(spotOf(toLeft, sessions)).toEqual({ edge: 'left', segment: 'start', index: 0 })
    expect(spotOf(withoutButton(toLeft, sessions), sessions)).toBeUndefined()
  })
})

describe('the shown canvas\'s bars', () => {
  it('draws what the window booted with until the canvas provides its bars, then follows them', () => {
    const booted = { layout: TOP_ONLY, isHidden: true }
    const store = new BarArrangementStore(booted)
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
    expect(store.visibility.getSnapshot()).toEqual({ isHidden: true })
    // Nowhere to keep a change yet: nothing changes.
    store.moveToEdge(search, 'left')
    store.toggleHidden()
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
    const listener = vi.fn()
    store.layout.subscribe(listener)
    const source = canvasBars()
    store.provide(source)
    // A canvas without bars of its own has the system default, shown.
    expect(store.layout.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    expect(store.visibility.getSnapshot()).toEqual({ isHidden: false })
    expect(listener).toHaveBeenCalledOnce()
    // Another canvas shown: its bars.
    source.set({ layout: TOP_ONLY, isHidden: false })
    expect(store.layout.getSnapshot()).toBe(TOP_ONLY)
  })

  it('sends every change to the canvas and draws it as the canvas keeps it', () => {
    const { store, source } = providedStore({ layout: TOP_ONLY, isHidden: false })
    store.moveToEdge(search, 'left')
    expect(store.layout.getSnapshot().left.start).toEqual([search])
    store.place(zoom, undefined)
    expect(spotOf(store.layout.getSnapshot(), zoom)).toBeUndefined()
    store.toggleHidden()
    expect(store.visibility.getSnapshot().isHidden).toBe(true)
    expect(source.setHidden).toHaveBeenCalledWith(true)
    // 「恢复默认摆法」: the canvas goes back on the system default.
    store.reset()
    expect(source.setLayout).toHaveBeenLastCalledWith(undefined)
    expect(store.layout.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
  })

  it('sends nothing when a move changes nothing', () => {
    const { store, source } = providedStore({ layout: TOP_ONLY, isHidden: false })
    store.moveToEdge(sessions, 'top')
    expect(source.setLayout).not.toHaveBeenCalled()
  })

  it('follows the newest source, and an older one given back leaves it', () => {
    const store = new BarArrangementStore({ layout: undefined, isHidden: false })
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
    const middles = { start: [100, 130, 160], centre: [], end: [1340, 1370] }
    expect(spotOnBar(sessions, 'top', { x: 140, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'start', index: 2 })
    expect(spotOnBar(sessions, 'top', { x: 1300, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'end', index: 0 })
    expect(spotOnBar(sessions, 'left', { x: 20, y: 700 }, WINDOW, { start: [60], end: [] })).toEqual({ edge: 'left', segment: 'end', index: 0 })
    expect(spotOnBar(sessions, 'left', { x: 20, y: 90 }, WINDOW, { start: [60], end: [] })).toEqual({ edge: 'left', segment: 'start', index: 1 })
  })

  it('takes the search over the top bar\'s middle into the centre, and any other button to an end there (S11 1.2)', () => {
    const middles = { start: [], end: [] }
    expect(spotOnBar(search, 'top', { x: 720 + 150, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'centre', index: 0 })
    expect(spotOnBar(search, 'top', { x: 720 + 151, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'end', index: 0 })
    expect(spotOnBar(settings, 'top', { x: 700, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'start', index: 0 })
    expect(spotOnBar(search, 'bottom', { x: 720, y: 880 }, WINDOW, middles)).toEqual({ edge: 'bottom', segment: 'start', index: 0 })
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
    const { store } = providedStore({ layout: TOP_ONLY, isHidden: false })
    const chooseButtons = vi.fn()
    registerBarMenus(menus, store, { chooseButtons }, t)
    const resolve = (kind: string, value: object) => resolvers.get(kind)?.(value) as readonly MenuAction[]
    return { store, chooseButtons, resolve }
  }
  const outline = (items: readonly MenuAction[]) => items.map(item => ({
    label: item.label,
    ...item.separatorBefore === true ? { separatorBefore: true } : {},
    ...item.children ? { children: item.children.map(child => child.label) } : {},
  }))

  it('offers moving to another bar, taking it off, the bar icon settings, the default and hiding the bars', () => {
    const { store, chooseButtons, resolve } = registered()
    const items = resolve(BAR_BUTTON_MENU_TARGET, { id: search })
    expect(outline(items)).toEqual([
      { label: 'bar.moveTo', children: ['bar.edge.top', 'bar.edge.left', 'bar.edge.right', 'bar.edge.bottom'] },
      { label: 'bar.remove' },
      { label: 'chooser.title…', separatorBefore: true },
      { label: 'bar.reset' },
      { label: 'bar.hide' },
    ])
    // The item shows its key from the shell's command.
    expect(items[4]?.commandId).toBe(TOGGLE_BARS_COMMAND)
    // The bar the button is on now is the checked one of the four.
    expect(items[0]?.children?.map(child => child.checked)).toEqual([true, false, false, false])
    void items[0]?.children?.[1]?.run?.()
    expect(store.layout.getSnapshot().left.start).toEqual([search])
    void resolve(BAR_BUTTON_MENU_TARGET, { id: search })[1]?.run?.()
    expect(spotOf(store.layout.getSnapshot(), search)).toBeUndefined()
    void items[2]?.run?.()
    expect(chooseButtons).toHaveBeenCalledOnce()
    void items[3]?.run?.()
    expect(store.layout.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    void items[4]?.run?.()
    expect(store.visibility.getSnapshot().isHidden).toBe(true)
  })

  it('offers on a bar only choosing, the default and hiding, without a line above', () => {
    const { resolve } = registered()
    expect(outline(resolve(BAR_MENU_TARGET, { edge: 'left' })))
      .toEqual([{ label: 'chooser.title…' }, { label: 'bar.reset' }, { label: 'bar.hide' }])
  })

  it('shows the bars again from the same item while they are hidden', () => {
    const { store, resolve } = registered()
    store.toggleHidden()
    const item = resolve(BAR_MENU_TARGET, { edge: 'left' }).at(-1)
    expect(item?.label).toBe('bar.show')
    void item?.run?.()
    expect(store.visibility.getSnapshot().isHidden).toBe(false)
  })

  it('gives the canvas\'s blank space 「显示边栏 / 隐藏边栏」 and 「边栏图标设置…」 under the same names (S11 1.4 第 9 条)', () => {
    const { store } = providedStore()
    const chooseButtons = vi.fn()
    const controls = barControls(store, { chooseButtons }, t)
    expect(controls.menuItems().map(item => [item.label, item.commandId])).toEqual([['bar.hide', TOGGLE_BARS_COMMAND], ['chooser.title…', undefined]])
    void controls.menuItems()[0]?.run?.()
    expect(controls.menuItems()[0]?.label).toBe('bar.show')
    void controls.menuItems()[1]?.run?.()
    expect(chooseButtons).toHaveBeenCalledOnce()
    expect(controls.chooserName()).toBe('chooser.title')
  })
})

describe('「边栏图标设置…」', () => {
  function open(layout: BarLayout, registeredIds: readonly [string, string | undefined][]) {
    const placeOn = vi.fn()
    const close = vi.fn()
    const descriptions = new Map([[settings, { id: settings, icon: 'general/settings' as const, press: () => {} }]])
    render(<BarChooser
      layout={layout} registered={new Map(registeredIds)} descriptions={descriptions} placeOn={placeOn} close={close} t={t}
    />)
    return { placeOn, close }
  }

  it('lists the fixed canvas button, the registered built-ins in order and the plugins apart', () => {
    open(TOP_ONLY, [[settings, undefined], [sessions, undefined], ['plugin.timer', 'Timer']])
    const rows = [...document.querySelectorAll<HTMLElement>('[data-oa-chooser-row]')].map(row => row.dataset.oaChooserRow)
    expect(rows).toEqual(['canvas', sessions, settings, 'plugin.timer'])
    expect(screen.getByText('chooser.canvasFixed')).toBeTruthy()
    expect(screen.getByText('chooser.plugins')).toBeTruthy()
    expect(screen.getByText('Timer')).toBeTruthy()
    expect(document.querySelector('[data-oa-chooser-row="canvas"] [role="radio"]')).toBeNull()
  })

  it('checks where each button is and changes it on a choice', () => {
    const layout = withoutButton(movedToEdge(TOP_ONLY, search, 'left'), settings)
    const { placeOn } = open(layout, [[search, undefined], [settings, undefined]])
    const checked = (id: string) => document.querySelector(`[data-oa-chooser-row="${id}"] [aria-checked="true"]`)?.textContent
    expect(checked(search)).toBe('chooser.place.left')
    expect(checked(settings)).toBe('chooser.place.none')
    const radios = screen.getByRole('radiogroup', { name: 'button.search' }).querySelectorAll('[role="radio"]')
    fireEvent.click(radios[0] as Element)
    fireEvent.click(radios[1] as Element)
    fireEvent.click(radios[4] as Element)
    expect(placeOn.mock.calls).toEqual([[search, 'top'], [search, undefined]])
  })

  it('closes from its button and from the dimmed window', () => {
    const { close } = open(TOP_ONLY, [])
    fireEvent.click(screen.getByRole('button', { name: 'chooser.close' }))
    fireEvent.click(document.querySelector('[aria-hidden="true"]') as Element)
    expect(close).toHaveBeenCalledTimes(2)
  })
})

describe('what the bar chooser says of the layout', () => {
  it('says the layout follows the canvas, each its own (S11 1.4 第 6 条), not the computer', () => {
    expect(zh['chooser.sub']).toBe('摆法跟着画布走，每张画布各有一套')
    expect(en['chooser.sub']).toBe('The layout follows the canvas: each canvas has its own')
  })
})
