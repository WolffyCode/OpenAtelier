// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { ContextMenus, ContextMenuTargetMap, MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { BAR_BUTTON_IDS, type BarButtonInfo, type BarLayout } from '../src/contract.ts'
import { BarButtonDescriptionStore, buttonName } from '../src/client/bar-buttons.ts'
import { foldOrder, foldedButtons, type BarFit } from '../src/client/bar-overflow.ts'
import { BAR_OVERFLOW_MENU_TARGET, OVERFLOW_ATTRIBUTE, registerOverflowMenu } from '../src/client/bar-menus.ts'
import type { RegisteredBarButtons } from '../src/client/bar-layout.ts'
import type { HostReach } from '../src/client/bar-offline.ts'
import { drawnButtonAnchor } from '../src/client/Bars.tsx'
import type { ShellLocaleKey } from '../src/client/locales.ts'

const { sessions, newSession, search, notifications, settings, zoom } = BAR_BUTTON_IDS
const t = ((key: string) => key) as Translate<ShellLocaleKey>

/** The default top row, with every button 28 long but search (88, with its word and keys) and zoom (48). */
const TOP: BarFit = {
  row: { start: [sessions, newSession, search], centre: [], end: [notifications, settings, zoom] },
  lengths: new Map([[sessions, 28], [newSession, 28], [search, 88], [notifications, 28], [settings, 28], [zoom, 48]]),
  room: 1000,
  kept: 0,
  gap: 2,
  startLead: 13,
}
/** What the six take with their five gaps and the divider: 248 + 10 + 13. */
const ALL_LENGTH = 271

describe('folding a bar too short for its buttons', () => {
  it('folds plugins first from the end back, then settings, new session, sessions, search, notifications and zoom last', () => {
    expect(foldOrder({ start: ['plugin.a', sessions, search], centre: [], end: [zoom, 'plugin.b', settings] }))
      .toEqual(['plugin.b', 'plugin.a', settings, sessions, search, zoom])
  })

  it('folds nothing while they fit, and one at a time until the rest and the 「⋯」 fit', () => {
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH }).folded).toEqual([])
    // One short: settings gives back 30 with its gap, the 「⋯」 takes 30, so new session goes too.
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH - 1 }).folded).toEqual([settings, newSession])
    // A wide plugin button goes first and alone makes room for the 「⋯」.
    const withWide: BarFit = {
      ...TOP, row: { ...TOP.row, start: [...TOP.row.start, 'plugin.wide'] }, lengths: new Map([...TOP.lengths, ['plugin.wide', 60]]),
    }
    expect(foldedButtons({ ...withWide, room: ALL_LENGTH + 30 }).folded).toEqual(['plugin.wide'])
  })

  it('drops the divider once the start end has no button left, and keeps the zoom the longest', () => {
    expect(foldedButtons({ ...TOP, room: 28 + 2 + 48 + 2 + 28 }).folded).toEqual([settings, newSession, sessions, search])
    expect(foldedButtons({ ...TOP, room: 0 }).folded).toEqual([settings, newSession, sessions, search, notifications, zoom])
  })

  it('keeps the drag stretch out of the room', () => {
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH + 120, kept: 120 }).folded).toEqual([])
    expect(foldedButtons({ ...TOP, room: ALL_LENGTH + 119, kept: 120 }).folded).toEqual([settings, newSession])
  })

  it('counts a button never measured as a plain one', () => {
    const side: BarFit = {
      row: { start: [sessions, 'plugin.timer'], centre: [], end: [] }, lengths: new Map(), room: 60, kept: 0, gap: 4, startLead: 0,
    }
    expect(foldedButtons(side).folded).toEqual([])
    // Folding one leaves the 「⋯」 no room beside the other: both go in it.
    expect(foldedButtons({ ...side, room: 59 }).folded).toEqual(['plugin.timer', sessions])
  })
})

describe('the top bar\'s centre field (S11 1.2)', () => {
  /** The default top row: the canvas button (120 of it before the room), the search alone in the centre. */
  const CENTRED: BarFit = {
    row: { start: [], centre: [search], end: [] }, lengths: new Map(), room: 1320, kept: 120, gap: 2, startLead: 13,
    centre: { middle: 600, widest: 300, narrowest: 160 },
  }

  /** The top row with this room, the window's middle this far into it, and these buttons at its end. */
  const centredAt = (room: number, middle: number, end: readonly string[] = []): BarFit => ({
    ...CENTRED, row: { ...CENTRED.row, end }, room, centre: { middle, widest: 300, narrowest: 160 },
  })

  it('is 300 wide at the window\'s middle while it has room, and shrinks as the room on its nearer side does', () => {
    expect(foldedButtons(CENTRED)).toEqual({ folded: [], centreWidth: 300 })
    // The canvas button is long: the middle is 100 into the room, so the field is 200 across it.
    expect(foldedButtons({ ...CENTRED, centre: { ...CENTRED.centre!, middle: 100 } })).toEqual({ folded: [], centreWidth: 200 })
    // Buttons at the end: the field keeps clear of them.
    expect(foldedButtons(centredAt(760, 380, [notifications, settings]))).toEqual({ folded: [], centreWidth: 300 })
    // Narrower: what is left after the end's 58 and the 120 kept to drag the window.
    expect(foldedButtons(centredAt(400, 200, [notifications, settings]))).toEqual({ folded: [], centreWidth: 400 - 58 - 120 })
  })

  it('folds into the 「⋯」 once even 160 does not fit, the drag stretch kept, settings going before it', () => {
    // 200 + 120 kept is all the room: 200.
    expect(foldedButtons(centredAt(320, 160)).centreWidth).toBe(200)
    expect(foldedButtons(centredAt(279, 140))).toEqual({ folded: [search], centreWidth: undefined })
    // Settings at the end folds first; the 「⋯」 takes its place, so the search goes too.
    expect(foldedButtons(centredAt(300, 150, [settings]))).toEqual({ folded: [settings, search], centreWidth: undefined })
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
      top: { start: [], centre: [], end: [BAR_BUTTON_IDS.zoom] }, bottom: { start: [], centre: [], end: [settings] },
      left: { start: [], centre: [], end: [] }, right: { start: [], centre: [], end: [] },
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
    const registered: RegisteredBarButtons = new Map([[settings, 'Gear'], ['plugin.timer', 'Timer'], ['plugin.bare', undefined]])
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
    descriptions.describe({ id: newSession, icon: 'session-new', press: () => {} })
    const registered = { getSnapshot: (): RegisteredBarButtons => new Map(), subscribe: () => () => {} }
    const hostReach = createSnapshotStore<HostReach>('connected')
    registerOverflowMenu(menus, { descriptions, registered, hostReach }, t)
    document.body.innerHTML = `<div data-oa-bar="top"><button ${OVERFLOW_ATTRIBUTE}>⋯</button></div>`
    const items = contribution?.resolve({ edge: 'top', ids: [settings, newSession, 'plugin.quiet'] }, new AbortController().signal) as readonly MenuAction[]
    expect(items.map(item => [item.label, item.icon?.value, item.commandId, item.disabled === true, item.hint === true]))
      .toEqual([
        ['button.settings', 'general/settings', 'settings.open', false, false],
        ['button.new-session', 'session-new', undefined, false, false],
        ['plugin.quiet', 'general/layout', undefined, true, false],
        ['bar.overflowWider', undefined, undefined, false, true],
      ])
    expect(items[0]?.headingBefore).toEqual({ label: 'bar.overflow' })
    expect(items.at(-1)?.separatorBefore).toBe(true)
    const side = contribution?.resolve({ edge: 'left', ids: [settings] }, new AbortController().signal) as readonly MenuAction[]
    expect(side.at(-1)?.label).toBe('bar.overflowTaller')
    expect(contribution?.resolve({ edge: 'top', ids: [] }, new AbortController().signal)).toEqual([])
    void items[0]?.run?.()
    expect(pressSettings).toHaveBeenCalledWith(document.querySelector(`[${OVERFLOW_ATTRIBUTE}]`))
    // Cut off from the backend, 新会话 is grey in the menu as on the bar, saying why (S16 一).
    hostReach.set('down')
    const offline = contribution?.resolve({ edge: 'top', ids: [settings, newSession] }, new AbortController().signal) as readonly MenuAction[]
    expect(offline.slice(0, 2).map(item => [item.label, item.disabled === true, item.disabledReason]))
      .toEqual([['button.settings', false, undefined], ['button.new-session', true, 'bar.offlineNewSession']])
  })
})
