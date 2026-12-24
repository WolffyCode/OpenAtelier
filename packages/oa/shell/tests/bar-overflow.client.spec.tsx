// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { ContextMenus, ContextMenuTargetMap, MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { BAR_BUTTON_IDS, type BarButtonInfo, type BarLayout } from '../src/contract.ts'
import { BarButtonDescriptionStore, buttonName, type BarButtons } from '../src/client/bar-buttons.ts'
import { BarMeasures } from '../src/client/bar-measures.ts'
import { foldOrder, foldedButtons, type BarFit } from '../src/client/bar-overflow.ts'
import { BAR_OVERFLOW_MENU_TARGET, OVERFLOW_ATTRIBUTE, registerOverflowMenu } from '../src/client/bar-menus.ts'
import type { RegisteredBarButtons } from '../src/client/bar-layout.ts'
import type { HostReach } from '../src/client/bar-offline.ts'
import { drawnButtonAnchor } from '../src/client/Bars.tsx'
import type { ShellLocaleKey } from '../src/client/locales.ts'

const { sessions, minimap, search, notifications, settings, zoom } = BAR_BUTTON_IDS
const t = ((key: string, values?: { count?: number }) => values?.count === undefined ? key : `${key} ${String(values.count)}`) as Translate<ShellLocaleKey>

/** Every built-in button on the top row, each 28 long but the zoom (48). */
const NO_BUTTONS: BarButtons = { registered: new Map(), descriptions: new Map() }
const TOP: BarFit = {
  buttons: NO_BUTTONS,
  row: { start: [sessions, minimap, search], end: [notifications, settings, zoom] },
  lengths: new Map([[sessions, 28], [minimap, 28], [search, 28], [notifications, 28], [settings, 28], [zoom, 48]]),
  room: 1000,
  kept: 0,
  gap: 2,
  startLead: 13,
}
/** What the six take with their five gaps and the divider: 188 + 10 + 13. */
const ALL_LENGTH = 211

describe('folding a bar too short for its buttons', () => {
  it('folds the user\'s from the end back, a card kind of theirs too, then the software\'s kinds in reverse grid order and system buttons last', () => {
    const descriptions = new BarButtonDescriptionStore(() => undefined)
    for (const [order, id] of ['kind:first', 'kind:last'].entries()) {
      descriptions.describe({ id, icon: 'g-note', press: () => {}, cardKind: { package: '@openatelier/component-chat', order } })
    }
    descriptions.describe({ id: 'kind:theirs', icon: 'g-note', press: () => {}, cardKind: { package: 'someone-board', order: 2 } })
    const row = { start: ['kind:last', 'plugin.a', 'kind:theirs', sessions, search], end: [zoom, 'kind:first', 'plugin.b', settings] }
    expect(foldOrder(row, { ...NO_BUTTONS, descriptions: descriptions.getSnapshot() }))
      .toEqual(['plugin.b', 'kind:theirs', 'plugin.a', 'kind:last', 'kind:first', settings, sessions, search, zoom])
  })

  it('folds nothing while they fit, and one at a time until the rest and the 「⋯」 fit', () => {
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH })).toEqual([])
    // One short: settings gives back 30 with its gap, the 「⋯」 takes 30, so sessions goes too.
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH - 1 })).toEqual([settings, sessions])
    // A wide plugin button goes first and alone makes room for the 「⋯」.
    const withWide: BarFit = {
      ...TOP, row: { ...TOP.row, start: [...TOP.row.start, 'plugin.wide'] }, lengths: new Map([...TOP.lengths, ['plugin.wide', 60]]),
    }
    expect(foldedButtons({ ...withWide, room: ALL_LENGTH + 30 })).toEqual(['plugin.wide'])
  })

  it('drops the divider once the start end has no button left, and keeps the zoom the longest', () => {
    expect(foldedButtons({ ...TOP, room: 28 + 2 + 48 + 2 + 28 })).toEqual([settings, sessions, search, minimap])
    expect(foldedButtons({ ...TOP, room: 0 })).toEqual([settings, sessions, search, minimap, notifications, zoom])
  })

  it('keeps the drag stretch out of the room', () => {
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH + 120, kept: 120 })).toEqual([])
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH + 119, kept: 120 })).toEqual([settings, sessions])
  })

  it('counts a button never measured as a plain one', () => {
    const side: BarFit = {
      buttons: NO_BUTTONS,
      row: { start: [sessions, 'plugin.timer'], end: [] }, lengths: new Map(), room: 60, kept: 0, gap: 4, startLead: 0,
    }
    expect(foldedButtons(side)).toEqual([])
    // Folding one leaves the 「⋯」 no room beside the other: both go in it.
    expect(foldedButtons({ ...side, room: 59 })).toEqual(['plugin.timer', sessions])
  })
})

describe('folding bars the window does not draw', () => {
  it('uses the lengths the buttons were last drawn with, and the room the window would give each bar', () => {
    const measures = new BarMeasures()
    const ids = Array.from({ length: 12 }, (_, index) => `plugin.${String(index)}`)
    const layout: BarLayout = {
      top: { start: [], end: [] }, left: { start: ids, end: [settings] },
      right: { start: [], end: [] }, bottom: { start: ids, end: [zoom] },
    }
    // A side bar has the window's height less the top row, the bottom bar: 436, 13 buttons with their gaps.
    expect(measures.foldedIn(layout, { width: 1440, height: 516 }, 84, NO_BUTTONS)).toEqual({ top: [], left: [], right: [], bottom: [] })
    // One pixel short of 13: the 「⋯」 takes the room of one, so two of the user's go in it.
    const low = measures.foldedIn(layout, { width: 1440, height: 515 }, 84, NO_BUTTONS)
    expect(low.left).toEqual(['plugin.11', 'plugin.10'])
    measures.keep('top', 'plugin.0', 1100)
    const wide = measures.foldedIn(layout, { width: 1440, height: 900 }, 84, NO_BUTTONS)
    expect(wide.bottom).toEqual(['plugin.11', 'plugin.10', 'plugin.9', 'plugin.8', 'plugin.7'])
    expect(wide.left).toEqual([])
  })
})

describe('what the buttons tell the shell', () => {
  it('keeps one description per id, the newest winning, and an older disposer leaves the newer', () => {
    const store = new BarButtonDescriptionStore(() => undefined)
    const listener = vi.fn()
    store.subscribe(listener)
    const first: BarButtonInfo = { id: search, icon: 'general/search', press: () => {} }
    const second: BarButtonInfo = { id: search, icon: 'general/settings', press: () => {} }
    const releaseFirst = store.describe(first)
    const releaseSecond = store.describe(second)
    releaseFirst()
    expect(store.getSnapshot().get(search)).toBe(second)
    releaseSecond()
    expect(store.getSnapshot().size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('says what a button is drawn as now: the button, the 「⋯」 of its bar while folded there, nothing off the bars (审查 2.4)', () => {
    const layout: BarLayout = {
      top: { start: [], end: [BAR_BUTTON_IDS.zoom] }, bottom: { start: [], end: [settings] },
      left: { start: [], end: [] }, right: { start: [], end: [] },
    }
    document.body.innerHTML = `<div data-oa-bar="top"><span data-oa-bar-unit="${BAR_BUTTON_IDS.zoom}" style="display: contents">`
      + '<span style="display: contents"><button data-chip="">100%</button></span></span></div>'
      + `<div data-oa-bar="bottom"><button ${OVERFLOW_ATTRIBUTE}>⋯</button></div>`
    expect(drawnButtonAnchor(BAR_BUTTON_IDS.zoom, layout)?.hasAttribute('data-chip')).toBe(true)
    expect(drawnButtonAnchor(settings, layout)?.hasAttribute(OVERFLOW_ATTRIBUTE)).toBe(true)
    expect(drawnButtonAnchor('plugin.timer', layout)).toBeUndefined()
    document.body.innerHTML = ''
  })

  it('names a built-in button in the shell\'s words and a plugin\'s by its label', () => {
    const registered: RegisteredBarButtons = new Map(
      [[settings, 'Gear'], ['plugin.timer', 'Timer'], ['plugin.bare', undefined]].map(([id, label]) => [id ?? '', { label, package: undefined }]),
    )
    expect([settings, 'plugin.timer', 'plugin.bare'].map(id => buttonName(id, registered, t)))
      .toEqual(['button.settings', 'Timer', 'plugin.bare'])
  })
})

/** Whether a registered menu is the 「⋯」's, so the test holds it with its own target type. */
function isOverflowMenu(
  registered: MenuContribution<keyof ContextMenuTargetMap>,
): registered is MenuContribution<typeof BAR_OVERFLOW_MENU_TARGET> {
  return registered.target === BAR_OVERFLOW_MENU_TARGET
}

describe('the 「⋯」 menu', () => {
  it('lists the folded buttons under its heading in folding order with their icons and keys, says a wider window brings them back, and presses them from the 「⋯」', () => {
    let contribution: MenuContribution<typeof BAR_OVERFLOW_MENU_TARGET> | undefined
    const menus: Pick<ContextMenus, 'register'> = {
      register: (registered) => {
        if (isOverflowMenu(registered)) contribution = registered
        return () => {}
      },
    }
    const descriptions = new BarButtonDescriptionStore(() => undefined)
    const pressSettings = vi.fn()
    descriptions.describe({ id: settings, icon: 'general/settings', command: 'settings.open' as ShortcutCommandId, press: pressSettings })
    const card = 'kind:chat'
    descriptions.describe({ id: card, cardKind: { package: undefined, order: 0 }, icon: 'session-new', press: () => {} })
    const registered = { getSnapshot: (): RegisteredBarButtons => new Map(), subscribe: () => () => {} }
    const hostReach = createSnapshotStore<HostReach>('connected')
    registerOverflowMenu(menus, { descriptions, registered, hostReach }, t)
    document.body.innerHTML = `<div data-oa-bar="top"><button ${OVERFLOW_ATTRIBUTE}>⋯</button></div>`
    const items = contribution?.resolve({ edge: 'top', ids: [settings, card, 'plugin.quiet'] }, new AbortController().signal) as readonly MenuAction[]
    expect(items.map(item => [item.label, item.icon?.value, item.commandId, item.disabled === true, item.hint === true]))
      .toEqual([
        ['button.settings', 'general/settings', 'settings.open', false, false],
        ['kind:chat', 'session-new', undefined, false, false],
        ['plugin.quiet', 'general/layout', undefined, true, false],
        ['bar.overflowWider', undefined, undefined, false, true],
      ])
    expect(items[0]?.headingBefore).toEqual({ label: 'bar.overflow 3' })
    expect(items.at(-1)?.separatorBefore).toBe(true)
    const side = contribution?.resolve({ edge: 'left', ids: [settings] }, new AbortController().signal) as readonly MenuAction[]
    expect(side.at(-1)?.label).toBe('bar.overflowTaller')
    expect(contribution?.resolve({ edge: 'top', ids: [] }, new AbortController().signal)).toEqual([])
    void items[0]?.run?.()
    expect(pressSettings).toHaveBeenCalledWith(document.querySelector(`[${OVERFLOW_ATTRIBUTE}]`))
    // Cut off from the backend, the card button is grey in the menu as on the bar, saying why (S16 一).
    hostReach.set('down')
    const offline = contribution?.resolve({ edge: 'top', ids: [settings, card] }, new AbortController().signal) as readonly MenuAction[]
    expect(offline.slice(0, 2).map(item => [item.label, item.disabled === true, item.disabledReason]))
      .toEqual([['button.settings', false, undefined], ['kind:chat', true, 'bar.offlineCard']])
  })
})
