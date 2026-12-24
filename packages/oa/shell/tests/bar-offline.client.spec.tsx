// @vitest-environment jsdom
/** S16 一: the bar buttons that need the backend are grey while the window is not connected to it. */
import { act } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, contextMenuHook, themeSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { apply, inject } from '../src/client/index.ts'
import { hostReachOf, offlineReasonOf } from '../src/client/bar-offline.ts'
import { readBootSnapshot } from '../src/boot/snapshot.ts'
import { BOOT_LOOK_SETTLE_MS } from '../src/client/boot-look.tsx'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, type BarArrangementService, type BarLayout } from '../src/contract.ts'

const t = (key: string) => key

describe('how the window reaches the backend', () => {
  it('reads a link that never got through as starting, given up on or not, and one that had been through as down', () => {
    expect(hostReachOf({ state: 'connected', since: 0 })).toBe('connected')
    expect(hostReachOf({ state: 'starting', since: 0 })).toBe('starting')
    expect(hostReachOf({ state: 'failed', since: 0, atStart: true })).toBe('starting')
    expect(hostReachOf({ state: 'reconnecting', since: 0 })).toBe('down')
    expect(hostReachOf({ state: 'failed', since: 0, atStart: false })).toBe('down')
  })

  it('greys every fixed button but settings at the start, only the kind button once cut off, and never a plugin\'s own', () => {
    const fixed = Object.values(BAR_BUTTON_IDS)
    const greyAtStart = fixed.filter(id => offlineReasonOf(id, 'starting', t) !== undefined)
    expect(greyAtStart).toEqual(fixed.filter(id => id !== BAR_BUTTON_IDS.settings))
    expect(fixed.filter(id => offlineReasonOf(id, 'down', t) !== undefined)).toEqual([])
    expect(offlineReasonOf(CARD_BUTTON, 'starting', t, true)).toBe('bar.startingCard')
    expect(offlineReasonOf(CARD_BUTTON, 'down', t, true)).toBe('bar.offlineCard')
    expect(offlineReasonOf(BAR_BUTTON_IDS.search, 'starting', t)).toBe('bar.offlineStarting')
    expect(offlineReasonOf('plugin.timer', 'starting', t)).toBeUndefined()
    expect(fixed.filter(id => offlineReasonOf(id, 'connected', t) !== undefined)).toEqual([])
  })
})

/** A canvas with every built-in button on its top row. */
const CARD_BUTTON = 'kind:fixture'
const TOP_ONLY: BarLayout = {
  top: {
    start: [BAR_BUTTON_IDS.sessions, CARD_BUTTON, BAR_BUTTON_IDS.search],
    end: [BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.zoom],
  },
  left: { start: [], end: [] }, right: { start: [], end: [] }, bottom: { start: [], end: [] },
}

/** What each ResizeObserver the bars make calls when what it watches changes size. */
const observed: (() => void)[] = []

/** The shell, mounted with a link to the backend the test sets, showing a canvas with every button on its top row. */
async function mountShell(link: HostLinkStatus) {
  // jsdom lays nothing out and has no ResizeObserver; the bars hear their sizes through one (watchBarSizes).
  observed.length = 0
  vi.stubGlobal('ResizeObserver', class {
    constructor(changed: () => void) { observed.push(changed) }
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  onTestFinished(() => { vi.unstubAllGlobals() })
  window.localStorage.clear()
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  runtime.releasePanelInfoSource()
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  ctx.provide('theme', { getTheme: () => themeSnapshot(), overrideTokens: vi.fn(() => () => {}) } as never)
  const status = createSnapshotStore<HostLinkStatus>(link)
  ctx.provide('hostStatus', { local: { status, reconnect: () => {} }, of: () => undefined } as never)
  runtime.slots.provideRoot({ props: { useContextMenu: contextMenuHook(() => {}) } })
  await runtime.mount({ inject, apply })
  const bars = runtime.ctx.get('barArrangement') as BarArrangementService
  bars.provide({
    currentCanvas: createSnapshotStore('first'), openDesign: createSnapshotStore(undefined),
    getSnapshot: () => ({ layout: TOP_ONLY, isHidden: false }), subscribe: () => () => {}, setLayout: () => {}, setHidden: () => {},
  })
  const button = (name: string) => () => <button onClick={() => { pressed.push(name) }}><svg viewBox='0 0 16 16'><path d={`M0 0h${String(name.length)}`} /></svg>{name}</button>
  const pressed: string[] = []
  for (const id of [BAR_BUTTON_IDS.sessions, CARD_BUTTON, BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.settings]) {
    runtime.slots.register({ name: BAR_BUTTON_SLOT, id }, button(id))
  }
  ctx.barButtons.describe({ id: CARD_BUTTON, cardKind: { package: undefined, order: 0 }, icon: 'g-note', press: () => {} })
  const view = runtime.renderRoot()
  const grey = () => [...view.container.querySelectorAll('[data-oa-offline] button')].map(part => part.textContent)
  return { runtime, view, status, grey, pressed }
}

describe('the bars without the backend', () => {
  it('draw the canvas button\'s placeholder and grey the buttons at the start, and give them back once connected', async () => {
    const { runtime, view, status, grey, pressed } = await mountShell({ state: 'starting', since: 0 })
    expect(grey()).toEqual([BAR_BUTTON_IDS.sessions, CARD_BUTTON, BAR_BUTTON_IDS.search])
    expect(view.container.querySelector('[data-oa-canvas-placeholder]')).not.toBeNull()
    const greySearch = view.container.querySelector<HTMLElement>('[data-oa-offline] [inert] button')
    expect(greySearch?.closest('[inert]')).not.toBeNull()
    expect(greySearch?.closest('[data-oa-offline]')?.getAttribute('aria-disabled')).toBe('true')
    view.container.querySelector<HTMLButtonElement>('button:not([data-oa-offline] button)')?.click()
    expect(pressed).toEqual([BAR_BUTTON_IDS.settings])
    act(() => { status.set({ state: 'connected', since: 1 }) })
    expect(grey()).toEqual([])
    // Connected, but the canvas plugin draws nothing yet: no placeholder stands in for a button that is not coming.
    expect(view.container.querySelector('[data-oa-canvas-placeholder]')).toBeNull()
    await act(async () => { runtime.slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>) })
    expect(view.container.textContent).toContain('Canvas')
  })

  it('grey only the kind button once cut off while in use, the canvas button staying', async () => {
    const { runtime, view, status, grey } = await mountShell({ state: 'connected', since: 0 })
    await act(async () => { runtime.slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>) })
    act(() => { status.set({ state: 'reconnecting', since: 1 }) })
    expect(grey()).toEqual([CARD_BUTTON])
    expect(view.container.querySelector('[data-oa-canvas-placeholder]')).toBeNull()
    act(() => { status.set({ state: 'failed', since: 2, atStart: false }) })
    expect(grey()).toEqual([CARD_BUTTON])
  })
})

describe('the snapshot for the boot screen', () => {
  it('keeps each drawn bar button\'s width and icon as SVG, the canvas button\'s width, the two glyphs and the language, and writes only when it changed', async () => {
    const { runtime } = await mountShell({ state: 'connected', since: 0 })
    const snapshot = readBootSnapshot(window.localStorage)
    expect(Object.keys(snapshot?.buttons ?? {})).toEqual([
      BAR_BUTTON_IDS.sessions, CARD_BUTTON, BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.settings,
    ])
    expect(snapshot?.buttons[BAR_BUTTON_IDS.search]?.icon).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(typeof snapshot?.buttons[BAR_BUTTON_IDS.search]?.width).toBe('number')
    expect(Object.keys(snapshot?.glyphs ?? {}).toSorted()).toEqual(['canvas', 'warning'])
    expect(snapshot?.language).toBe(runtime.ctx.locale.getSnapshot().active)
    expect(snapshot?.canvasWidth).toBeUndefined()
    // The canvas button drawn: its width is kept too, the placeholder's never; a change of size is kept once the bars
    // stand still, or as the window goes away.
    await act(async () => { runtime.slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>) })
    act(() => { for (const resized of observed) resized() })
    expect(readBootSnapshot(window.localStorage)?.canvasWidth).toBeUndefined()
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(typeof readBootSnapshot(window.localStorage)?.canvasWidth).toBe('number')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    await act(async () => { runtime.slots.register({ name: 'shell.overlay', id: 'test.over' }, () => <p>over</p>) })
    expect(write).not.toHaveBeenCalledWith('openatelier.shell.boot-snapshot', expect.anything())
  })

  it('keeps a run of size changes once, after the bars stand still (zooming changes the zoom chip\'s width every step)', async () => {
    await mountShell({ state: 'connected', since: 0 })
    // The look kept once the fonts are in, first; from then on the bars' sizes are watched.
    await vi.waitFor(() => { expect(readBootSnapshot(window.localStorage)).toBeDefined() })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => { vi.useRealTimers() })
    // Another test may have spied on it already: only the writes from here on count.
    const write = vi.spyOn(Storage.prototype, 'setItem')
    write.mockClear()
    onTestFinished(() => { write.mockRestore() })
    const kept = () => write.mock.calls.filter(([key]) => key === 'openatelier.shell.boot-snapshot').length
    const unit = document.querySelector<HTMLElement>(`[data-oa-bar-unit="${BAR_BUTTON_IDS.search}"] button`)
    for (let step = 0; step < 20; step += 1) {
      // Each step draws the button a little wider, as the chip's percentage does.
      vi.spyOn(unit ?? document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 40 + step, 28))
      act(() => { for (const resized of observed) resized() })
      vi.advanceTimersByTime(BOOT_LOOK_SETTLE_MS / 4)
    }
    expect(kept()).toBe(0)
    vi.advanceTimersByTime(BOOT_LOOK_SETTLE_MS)
    expect(kept()).toBe(1)
  })

  it('measures nothing before the web fonts are in, and keeps the look once they are', async () => {
    // The bars drawn in the fallback font are narrower; a snapshot kept then would make the next boot screen's parts move.
    const fonts = Promise.withResolvers<undefined>()
    const jsdomFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: fonts.promise } })
    onTestFinished(() => {
      if (jsdomFonts === undefined) Reflect.deleteProperty(document, 'fonts')
      else Object.defineProperty(document, 'fonts', jsdomFonts)
    })
    await mountShell({ state: 'connected', since: 0 })
    expect(readBootSnapshot(window.localStorage)).toBeUndefined()
    await act(async () => { fonts.resolve(undefined) })
    expect(Object.keys(readBootSnapshot(window.localStorage)?.buttons ?? {})).toContain(BAR_BUTTON_IDS.search)
  })
})

describe('measuring the bars (审查 3.1)', () => {
  it('measures again when a bar or its buttons change size, not when the bars draw again for something else', async () => {
    const { status } = await mountShell({ state: 'starting', since: 0 })
    const measured = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    act(() => { status.set({ state: 'connected', since: 1 }) })
    act(() => { status.set({ state: 'reconnecting', since: 2 }) })
    expect(measured).not.toHaveBeenCalled()
    act(() => { for (const resized of observed) resized() })
    expect(measured).toHaveBeenCalled()
  })
})
