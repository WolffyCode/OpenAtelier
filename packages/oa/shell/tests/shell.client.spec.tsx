// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, contextMenuHook, themeSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { ShellLayout } from '../src/client/layout.ts'
import { apply, inject } from '../src/client/index.ts'
import { OPENATELIER_THEME_TOKENS, THEME_SOURCE } from '../src/client/theme-tokens.ts'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, SHELL_STAGE_SLOT, towardCanvas } from '../src/contract.ts'
import { DEFAULT_BAR_LAYOUT, placedLayout } from '../src/client/bar-layout.ts'

it('keeps the conversation selected and cancels superseded or disposed navigation', () => {
  const layout = new ShellLayout()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => { warn.mockRestore() })
  const first = layout.beginNavigation()
  const next = layout.beginNavigation()
  expect(first.aborted).toBe(true)
  expect(next.aborted).toBe(false)
  layout.selectPanel(null)
  expect(warn).not.toHaveBeenCalled()
  expect(next.aborted).toBe(true)
  const last = layout.beginNavigation()
  layout.dispose()
  expect(last.aborted).toBe(true)
})

it.each(['selectPanel', 'openRightbar', 'closeRightbar', 'toggleSidebar'] as const)('reports unsupported %s', (method) => {
  const layout = new ShellLayout()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  onTestFinished(() => { warn.mockRestore() })
  if (method === 'selectPanel') layout.selectPanel('test' as MainPanelId)
  else layout[method]()
  expect(warn).toHaveBeenCalledWith('oa-shell: layout compat:', method, ...(method === 'selectPanel' ? ['test'] : []))
  expect(layout.panelInfo.getSnapshot().activePanelId).toBeNull()
})

async function mountShell(stored: Readonly<Record<string, string>> = {}) {
  // The bar layout is kept on the device; each test starts from the default, or from what it stores.
  window.localStorage.clear()
  for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value)
  // jsdom lays nothing out and has no ResizeObserver; the bars hear their sizes through one (watchBarSizes).
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const runtime = await SlotTestRuntime.create()
  const releasePalette = vi.fn()
  const overrideTokens = vi.fn(() => releasePalette)
  onTestFinished(() => runtime.dispose())
  runtime.releasePanelInfoSource()
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  ctx.provide('theme', { getTheme: () => themeSnapshot(), overrideTokens } as never)
  const openedMenus: ContextMenuTarget[] = []
  runtime.slots.provideRoot({ props: { useContextMenu: contextMenuHook((target: ContextMenuTarget) => { openedMenus.push(target) }) } })
  const shell = await runtime.mount({ inject, apply })
  return { runtime, shell, overrideTokens, releasePalette, openedMenus }
}

it('lays the OpenAtelier theme tokens over the theme while mounted and removes it on unmount', async () => {
  const { shell, overrideTokens, releasePalette } = await mountShell()
  expect(overrideTokens).toHaveBeenCalledExactlyOnceWith(THEME_SOURCE, OPENATELIER_THEME_TOKENS)
  expect(releasePalette).not.toHaveBeenCalled()
  await shell.dispose()
  expect(releasePalette).toHaveBeenCalledOnce()
})

it('tracks theme changes only while the shell owns the document', async () => {
  const { runtime, shell } = await mountShell()
  const dark = themeSnapshot({ colorScheme: 'dark' })
  expect(document.documentElement.style.colorScheme).toBe('light')
  runtime.ctx.emit('theme/change', dark)
  expect(document.documentElement.style.colorScheme).toBe('dark')
  expect(document.body.hasAttribute('data-ds-dark-theme')).toBe(true)
  await shell.dispose()
  runtime.ctx.emit('theme/change', dark)
  expect(document.documentElement.style.colorScheme).toBe('')
  expect(document.body.hasAttribute('data-ds-dark-theme')).toBe(false)
})

it('renders the stage, the top row, bottom and overlay without mounting the original panels', async () => {
  const { runtime } = await mountShell()
  const { slots } = runtime
  expect(slots.entries('root')).toHaveLength(1)
  expect(runtime.ctx.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  expect(slots.spec('main')).toBeUndefined()
  expect(slots.spec('sidebar')).toBeUndefined()
  expect(slots.spec('rightbar')).toBeUndefined()
  slots.register({ name: SHELL_STAGE_SLOT }, () => <div>Stage</div>)
  const button = (name: string) => ({ edge }: { readonly edge: string }) => <button data-edge={edge}>{name}</button>
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.settings }, button('Settings'))
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.search }, button('Search'))
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.sessions }, button('Sessions'))
  // A plugin's own button stays off the bars until the user puts it on one (S11 1.4).
  slots.register({ name: BAR_BUTTON_SLOT, id: 'plugin.timer' }, button('Timer'))
  slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>)
  slots.register({ name: 'shell.bottom' }, () => <div>Bottom</div>)
  slots.register({ name: 'shell.overlay', id: 'dialog' }, () => <div>Overlay</div>)
  const view = runtime.renderRoot()
  expect(view.container.textContent).toBe('StageCanvasSessionsSearchSettingsBottomOverlay')
  const bars = [...view.container.querySelectorAll<HTMLElement>('[data-oa-bar]')]
  // Only the top row: nothing is placed on the other edges.
  expect(bars.map(bar => bar.dataset.oaBar)).toEqual(['top'])
  const [start, end] = [...bars[0]?.children ?? []]
  // Its start: the canvas button, a divider, then the buttons in layout order; its end: the window ones.
  expect([...start?.querySelectorAll('button, [aria-hidden="true"]') ?? []].map(part => part.textContent || '|')).toEqual(['Canvas', '|', 'Sessions', 'Search'])
  expect(end?.textContent).toBe('Settings')
  expect([...view.container.querySelectorAll<HTMLElement>('[data-edge]')].map(part => part.dataset.edge)).toEqual(['top', 'top', 'top'])
  const frame = bars[0]?.parentElement as HTMLElement
  // The top row always fades cards under it, 16 past its 40 (S11 1.3); an edge without a bar takes and fades nothing.
  const variables = ['--oa-bar-top', '--oa-bar-top-fade', '--oa-bar-left', '--oa-bar-bottom', '--oa-bar-bottom-fade', '--toast-bottom']
  expect(variables.map(name => frame.style.getPropertyValue(name))).toEqual(['40px', '16px', '0px', '0px', '0px', '18px'])
})

it('opens a button\'s menu on the button, the bar\'s on its empty space, and the canvas button keeps its own', async () => {
  const { runtime, openedMenus } = await mountShell()
  const { slots } = runtime
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.search }, () => <button>Search</button>)
  slots.register({ name: BAR_CANVAS_SLOT }, () => <button onContextMenu={(event) => { event.preventDefault() }}>Canvas</button>)
  const view = runtime.renderRoot()
  const top = view.container.querySelector('[data-oa-bar="top"]') as HTMLElement
  fireEvent.contextMenu(view.getByText('Search'), { clientX: 120, clientY: 20 })
  fireEvent.contextMenu(top, { clientX: 700, clientY: 20 })
  fireEvent.contextMenu(view.getByText('Canvas'), { clientX: 90, clientY: 20 })
  expect(openedMenus).toEqual([
    { kind: 'oa-bar-button', value: { id: BAR_BUTTON_IDS.search } },
    { kind: 'oa-bar', value: { edge: 'top' } },
  ])
  // The button stays the focus stop; its wrapper does not add one.
  const unit = view.container.querySelector(`[data-oa-bar-unit="${BAR_BUTTON_IDS.search}"]`)
  expect(unit?.contains(view.getByText('Search'))).toBe(true)
  expect(unit?.hasAttribute('tabindex')).toBe(false)
})

it('draws only the registered buttons of the layout, and a bar only with a button on it', () => {
  const registered = new Map([BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.settings, 'plugin.timer'].map(id => [id, undefined]))
  expect(placedLayout(DEFAULT_BAR_LAYOUT, registered)).toEqual({
    top: { start: [BAR_BUTTON_IDS.sessions], end: [BAR_BUTTON_IDS.settings] },
    left: { start: [], end: [] }, right: { start: [], end: [] }, bottom: { start: [], end: [] },
  })
  const moved = { ...DEFAULT_BAR_LAYOUT, left: { start: [BAR_BUTTON_IDS.sessions, 'plugin.gone'], end: [] } }
  expect(placedLayout(moved, registered).left).toEqual({ start: [BAR_BUTTON_IDS.sessions], end: [] })
})

it('hides all the bars but the canvas button, gives the canvas their room, and peeks the one the pointer rests on', async () => {
  const leftBar = {
    ...DEFAULT_BAR_LAYOUT, top: { start: [BAR_BUTTON_IDS.search], end: [] }, left: { start: [BAR_BUTTON_IDS.sessions], end: [] },
  }
  const { runtime } = await mountShell({
    'openatelier.shell.bar-layout': JSON.stringify(leftBar), 'openatelier.shell.bars-hidden': 'hidden',
  })
  const { slots } = runtime
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.search }, () => <button>Search</button>)
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.sessions }, () => <button>Sessions</button>)
  slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>)
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const view = runtime.renderRoot()
  const shownBars = () => [...view.container.querySelectorAll<HTMLElement>('[data-oa-bar]')]
    .map(bar => `${bar.dataset.oaBar ?? ''}${bar.dataset.oaPeek === undefined ? '' : ' peek'}:${bar.textContent}`)
  const frame = view.container.querySelector<HTMLElement>('[data-oa-bar="top"]')?.parentElement as HTMLElement
  const insets = () => ['--oa-bar-top', '--oa-bar-left', '--oa-bar-left-fade'].map(name => frame.style.getPropertyValue(name))
  expect(shownBars()).toEqual(['top:Canvas'])
  expect(insets()).toEqual(['40px', '0px', '0px'])
  const pointAt = (x: number, y: number) => {
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y })) })
  }
  pointAt(3, 400)
  act(() => { vi.advanceTimersByTime(299) })
  expect(shownBars()).toEqual(['top:Canvas'])
  act(() => { vi.advanceTimersByTime(1) })
  expect(shownBars()).toEqual(['top:Canvas', 'left peek:Sessions'])
  // It shows over the cards: the canvas keeps the room it had.
  expect(insets()).toEqual(['40px', '0px', '0px'])
  pointAt(30, 400)
  pointAt(200, 400)
  act(() => { vi.advanceTimersByTime(900) })
  pointAt(30, 400)
  act(() => { vi.advanceTimersByTime(2000) })
  expect(shownBars()).toEqual(['top:Canvas', 'left peek:Sessions'])
  pointAt(200, 400)
  act(() => { vi.advanceTimersByTime(1000) })
  expect(shownBars()).toEqual(['top:Canvas'])
  // The top row's buttons come back after a rest anywhere in it.
  pointAt(600, 20)
  act(() => { vi.advanceTimersByTime(300) })
  expect(shownBars()).toEqual(['top peek:CanvasSearch'])
})

it('opens tooltips and menus toward the canvas from every edge', () => {
  expect((['top', 'bottom', 'left', 'right'] as const).map(towardCanvas)).toEqual(['bottom', 'top', 'right', 'left'])
})

it('tracks focus and list renames and restores the product title on unmount', async () => {
  const { runtime } = await mountShell()
  const first = await runtime.sessions.add({ id: 'first' })
  const second = await runtime.sessions.add({ id: 'second' })
  const commandInstance = createSnapshotStore<string | undefined>(undefined)
  const surfaces = runtime.ctx.uiSession.surfaces
  const releaseOwner = surfaces.registerFocusOwner({ commandInstance })
  const releaseFirst = surfaces.register({ sessionId: first, element: document.createElement('div'), kind: 'embedded', instance: 'a' })
  const releaseSecond = surfaces.register({ sessionId: second, element: document.createElement('div'), kind: 'embedded', instance: 'b' })
  onTestFinished(() => {
    releaseFirst()
    releaseSecond()
    releaseOwner()
  })
  const view = runtime.renderRoot()
  const product = document.title
  expect(product).toBeTruthy()
  act(() => { commandInstance.set('a') })
  expect(document.title).toBe(`first — ${product}`)
  await runtime.sessions.updateSummary(first, { displayTitle: 'new title' })
  expect(document.title).toBe(`new title — ${product}`)
  act(() => { commandInstance.set(undefined) })
  expect(document.title).toBe(product)
  act(() => { commandInstance.set('b') })
  expect(document.title).toBe(`second — ${product}`)
  view.unmount()
  expect(document.title).toBe(product)
})
