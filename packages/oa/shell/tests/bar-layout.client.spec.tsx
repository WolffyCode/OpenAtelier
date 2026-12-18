// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ContextMenus, MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_BUTTON_IDS } from '../src/contract.ts'
import {
  BarLayoutStore, DEFAULT_BAR_LAYOUT, movedToEdge, spotOf, withButtonAt, withoutButton, type BarLayout, type DeviceStorage,
} from '../src/client/bar-layout.ts'
import { BAR_BUTTON_MENU_TARGET, BAR_MENU_TARGET, barControls, registerBarMenus } from '../src/client/bar-menus.ts'
import { BarVisibilityStore, TOGGLE_BARS_COMMAND } from '../src/client/bar-visibility.ts'
import { edgeAt, spotOnBar } from '../src/client/Bars.tsx'
import { BarChooser } from '../src/client/BarChooser.tsx'
import type { ShellLocaleKey } from '../src/client/locales.ts'

const { sessions, newSession, search, notifications, settings, zoom } = BAR_BUTTON_IDS
const STORAGE_KEY = 'openatelier.shell.bar-layout'
const WINDOW = { width: 1440, height: 900 }

/** The copy as its keys, so the tests read which text each part shows. */
const t = ((key: string, vars?: Record<string, string>) => vars === undefined ? key : `${key}${JSON.stringify(vars)}`) as Translate<ShellLocaleKey>

function memoryStorage(initial?: string): DeviceStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>(initial === undefined ? [] : [[STORAGE_KEY, initial]])
  return {
    items,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value) },
    removeItem: (key) => { items.delete(key) },
  }
}

function quietWarnings() {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => { warn.mockRestore() })
  return warn
}

afterEach(cleanup)

describe('moving buttons in the layout', () => {
  it('puts a button at a spot counted once it has left its old one, and past the end last', () => {
    const moved = withButtonAt(DEFAULT_BAR_LAYOUT, sessions, { edge: 'top', segment: 'start', index: 2 })
    expect(moved.top.start).toEqual([newSession, search, sessions])
    const last = withButtonAt(DEFAULT_BAR_LAYOUT, zoom, { edge: 'left', segment: 'end', index: 99 })
    expect(last.left).toEqual({ start: [], end: [zoom] })
    expect(last.top.end).toEqual([notifications, settings])
    expect(withoutButton(DEFAULT_BAR_LAYOUT, search).top.start).toEqual([sessions, newSession])
  })

  it('moves to another bar the way the menu does: same end across, the start of a side bar', () => {
    const toBottom = movedToEdge(DEFAULT_BAR_LAYOUT, settings, 'bottom')
    expect(toBottom.bottom).toEqual({ start: [], end: [settings] })
    const toLeft = movedToEdge(toBottom, sessions, 'left')
    expect(toLeft.left).toEqual({ start: [sessions], end: [] })
    // From a side bar there is no left or right end to keep: it goes to the start.
    expect(movedToEdge(toLeft, sessions, 'top').top.start).toEqual([newSession, search, sessions])
    expect(movedToEdge(DEFAULT_BAR_LAYOUT, sessions, 'top')).toBe(DEFAULT_BAR_LAYOUT)
    expect(spotOf(toLeft, sessions)).toEqual({ edge: 'left', segment: 'start', index: 0 })
    expect(spotOf(withoutButton(toLeft, sessions), sessions)).toBeUndefined()
  })
})

describe('the layout kept on this device', () => {
  it('starts from the default, keeps every change and tells its listeners', () => {
    const storage = memoryStorage()
    const store = new BarLayoutStore(storage)
    expect(store.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    const listener = vi.fn()
    store.subscribe(listener)
    store.moveToEdge(search, 'left')
    store.place(zoom, undefined)
    expect(listener).toHaveBeenCalledTimes(2)
    const kept = JSON.parse(storage.items.get(STORAGE_KEY) ?? 'null') as BarLayout
    expect(kept).toEqual(store.getSnapshot())
    expect(kept.left.start).toEqual([search])
    expect(spotOf(kept, zoom)).toBeUndefined()
    // The next window of the device opens with it.
    expect(new BarLayoutStore(storage).getSnapshot()).toEqual(kept)
  })

  it('does not write or tell anyone when nothing changes', () => {
    const storage = memoryStorage()
    const store = new BarLayoutStore(storage)
    const listener = vi.fn()
    store.subscribe(listener)
    store.moveToEdge(sessions, 'top')
    expect(listener).not.toHaveBeenCalled()
    expect(storage.items.size).toBe(0)
  })

  it.each([
    ['text that is not JSON', '{'],
    ['a value that is not a layout', '[1, 2]'],
    ['an edge missing', JSON.stringify({ top: { start: [], end: [] } })],
    ['an id that is not text', JSON.stringify({ ...DEFAULT_BAR_LAYOUT, left: { start: [7], end: [] } })],
  ])('starts from the default over %s', (_, stored) => {
    quietWarnings()
    expect(new BarLayoutStore(memoryStorage(stored)).getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
  })

  it('goes back to the default and forgets the kept layout', () => {
    const storage = memoryStorage()
    const store = new BarLayoutStore(storage)
    store.moveToEdge(settings, 'right')
    const listener = vi.fn()
    store.subscribe(listener)
    store.reset()
    expect(store.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    expect(storage.items.has(STORAGE_KEY)).toBe(false)
    expect(listener).toHaveBeenCalledOnce()
  })

  it('still shows a change the device refuses to keep, and says so', () => {
    const warn = quietWarnings()
    const refusing: DeviceStorage = {
      getItem: () => { throw new Error('off') },
      setItem: () => { throw new Error('full') },
      removeItem: () => { throw new Error('off') },
    }
    const store = new BarLayoutStore(refusing)
    store.moveToEdge(search, 'bottom')
    expect(store.getSnapshot().bottom.start).toEqual([search])
    store.reset()
    expect(store.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    expect(warn.mock.calls.map(call => String(call[0]))).toEqual([
      'oa-shell: cannot read the bar layout', 'oa-shell: cannot keep the bar layout', 'oa-shell: cannot forget the bar layout',
    ])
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

  it('picks the end on the pointer side of the middle, after the buttons it has passed', () => {
    const middles = { start: [100, 130, 160], end: [1340, 1370] }
    expect(spotOnBar('top', { x: 140, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'start', index: 2 })
    expect(spotOnBar('top', { x: 1300, y: 20 }, WINDOW, middles)).toEqual({ edge: 'top', segment: 'end', index: 0 })
    expect(spotOnBar('left', { x: 20, y: 700 }, WINDOW, { start: [60], end: [] })).toEqual({ edge: 'left', segment: 'end', index: 0 })
    expect(spotOnBar('left', { x: 20, y: 90 }, WINDOW, { start: [60], end: [] })).toEqual({ edge: 'left', segment: 'start', index: 1 })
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
    const store = new BarLayoutStore(memoryStorage())
    const visibility = new BarVisibilityStore(memoryStorage())
    const chooseButtons = vi.fn()
    registerBarMenus(menus, store, visibility, { chooseButtons }, t)
    const resolve = (kind: string, value: object) => resolvers.get(kind)?.(value) as readonly MenuAction[]
    return { store, visibility, chooseButtons, resolve }
  }
  const outline = (items: readonly MenuAction[]) => items.map(item => ({
    label: item.label,
    ...item.separatorBefore === true ? { separatorBefore: true } : {},
    ...item.children ? { children: item.children.map(child => child.label) } : {},
  }))

  it('offers moving to another bar, taking it off, the bar icon settings, the default and hiding the bars', () => {
    const { store, visibility, chooseButtons, resolve } = registered()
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
    expect(store.getSnapshot().left.start).toEqual([search])
    void resolve(BAR_BUTTON_MENU_TARGET, { id: search })[1]?.run?.()
    expect(spotOf(store.getSnapshot(), search)).toBeUndefined()
    void items[2]?.run?.()
    expect(chooseButtons).toHaveBeenCalledOnce()
    void items[3]?.run?.()
    expect(store.getSnapshot()).toBe(DEFAULT_BAR_LAYOUT)
    void items[4]?.run?.()
    expect(visibility.getSnapshot().isHidden).toBe(true)
  })

  it('offers on a bar only choosing, the default and hiding, without a line above', () => {
    const { resolve } = registered()
    expect(outline(resolve(BAR_MENU_TARGET, { edge: 'left' })))
      .toEqual([{ label: 'chooser.title…' }, { label: 'bar.reset' }, { label: 'bar.hide' }])
  })

  it('shows the bars again from the same item while they are hidden', () => {
    const { visibility, resolve } = registered()
    visibility.toggleHidden()
    const item = resolve(BAR_MENU_TARGET, { edge: 'left' }).at(-1)
    expect(item?.label).toBe('bar.show')
    void item?.run?.()
    expect(visibility.getSnapshot().isHidden).toBe(false)
  })

  it('gives the canvas\'s blank space 「显示边栏 / 隐藏边栏」 and 「边栏图标设置…」 under the same names (S11 1.4 第 9 条)', () => {
    const visibility = new BarVisibilityStore(memoryStorage())
    const chooseButtons = vi.fn()
    const controls = barControls(visibility, { chooseButtons }, t)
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
    open(DEFAULT_BAR_LAYOUT, [[settings, undefined], [sessions, undefined], ['plugin.timer', 'Timer']])
    const rows = [...document.querySelectorAll<HTMLElement>('[data-oa-chooser-row]')].map(row => row.dataset.oaChooserRow)
    expect(rows).toEqual(['canvas', sessions, settings, 'plugin.timer'])
    expect(screen.getByText('chooser.canvasFixed')).toBeTruthy()
    expect(screen.getByText('chooser.plugins')).toBeTruthy()
    expect(screen.getByText('Timer')).toBeTruthy()
    expect(document.querySelector('[data-oa-chooser-row="canvas"] [role="radio"]')).toBeNull()
  })

  it('checks where each button is and changes it on a choice', () => {
    const layout = withoutButton(movedToEdge(DEFAULT_BAR_LAYOUT, search, 'left'), settings)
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
    const { close } = open(DEFAULT_BAR_LAYOUT, [])
    fireEvent.click(screen.getByRole('button', { name: 'chooser.close' }))
    fireEvent.click(document.querySelector('[aria-hidden="true"]') as Element)
    expect(close).toHaveBeenCalledTimes(2)
  })
})
