// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, contextMenuHook, themeSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ProjectColorName } from '@openatelier/ui-brand/client/palette'
import { ACCENT_TOKENS, accentPropertiesOf } from '../src/client/accent.ts'
import { ShellLayout } from '../src/client/layout.ts'
import { apply, inject } from '../src/client/index.ts'
import { OPENATELIER_THEME_TOKENS, THEME_SOURCE } from '../src/client/theme-tokens.ts'
import {
  BAR_BUTTON_IDS, BAR_BUTTON_SLOT, BAR_CANVAS_SLOT, SHELL_STAGE_SLOT, towardCanvas, type BarArrangementService,
} from '../src/contract.ts'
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
  // The boot snapshot is kept on the device; each test starts without one, or from what it stores.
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

it('changes only the body accent while previewing a canvas color and preserves it through a theme refresh', async () => {
  const { runtime, shell, overrideTokens } = await mountShell()
  const changed = vi.fn()
  const stop = runtime.ctx.on('theme/change', changed)
  const source = createSnapshotStore<ProjectColorName | undefined>('teal')
  const release = runtime.ctx.accentColor.provide(source)
  const bodyAccent = () => Object.fromEntries(Object.values(ACCENT_TOKENS).map(token => [
    token, document.body.style.getPropertyValue(token),
  ]))
  expect(bodyAccent()).toEqual(accentPropertiesOf('teal'))
  source.set('rose')
  expect(bodyAccent()).toEqual(accentPropertiesOf('rose'))
  expect(changed).not.toHaveBeenCalled()
  expect(overrideTokens).toHaveBeenCalledOnce()
  stop()
  runtime.ctx.emit('theme/change', themeSnapshot({ colorScheme: 'dark' }))
  expect(bodyAccent()).toEqual(accentPropertiesOf('rose'))
  release()
  expect(bodyAccent()).toEqual(accentPropertiesOf('purple'))
  await shell.dispose()
  expect(Object.values(bodyAccent()).every(value => value === '')).toBe(true)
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
  // Sessions and the search are off the bars by default, and a plugin's own button until the user puts it on one (S11 1.1,
  // 1.4).
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.sessions }, button('Sessions'))
  slots.register({ name: BAR_BUTTON_SLOT, id: 'plugin.timer' }, button('Timer'))
  slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>)
  slots.register({ name: 'shell.bottom' }, () => <div>Bottom</div>)
  slots.register({ name: 'shell.overlay', id: 'dialog' }, () => <div>Overlay</div>)
  const view = runtime.renderRoot()
  expect(view.container.textContent).toBe('StageCanvasSettingsBottomOverlay')
  const bars = [...view.container.querySelectorAll<HTMLElement>('[data-oa-bar]')]
  // The top row and the right bar; the zoom, the bottom bar's one button, is not registered here.
  expect(bars.map(bar => bar.dataset.oaBar)).toEqual(['top', 'right'])
  const segments = [...bars[0]?.children ?? []].map(part => [part.getAttribute('data-segment'), part.textContent])
  // The canvas button alone at the start, without a divider.
  expect(segments).toEqual([['start', 'Canvas'], ['end', '']])
  expect([...view.container.querySelectorAll<HTMLElement>('[data-edge]')].map(part => part.dataset.edge)).toEqual(['right'])
  const frame = bars[0]?.parentElement as HTMLElement
  // Cards are cut 4 past the buttons (S11 1.3, owner 2026-12-19): under the top row's 40 at 38, under the right bar's 44
  // at 40 from the edge; an edge without a bar takes and cuts nothing.
  const variables = [
    '--oa-bar-top', '--oa-clip-top', '--oa-bar-right', '--oa-clip-right', '--oa-bar-bottom', '--oa-clip-bottom', '--oa-clip-left', '--toast-bottom',
  ]
  expect(variables.map(name => frame.style.getPropertyValue(name))).toEqual(['40px', '38px', '44px', '40px', '0px', '0px', '0px', '18px'])
})

it('opens a button\'s menu on the button, the bar\'s on its empty space, and the canvas button keeps its own', async () => {
  const { runtime, openedMenus } = await mountShell()
  const searchOnTop = { ...DEFAULT_BAR_LAYOUT, top: { start: [BAR_BUTTON_IDS.search], end: [] } }
  const arrangement = runtime.ctx.get('barArrangement') as BarArrangementService
  arrangement.provide({
    currentCanvas: createSnapshotStore('first'),
    getSnapshot: () => ({ layout: searchOnTop, isHidden: false }), subscribe: () => () => {}, setLayout: () => {}, setHidden: () => {},
  })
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
    top: { start: [], end: [] }, left: { start: [], end: [] },
    right: { start: [BAR_BUTTON_IDS.settings], end: [] }, bottom: { start: [], end: [] },
  })
  const moved = { ...DEFAULT_BAR_LAYOUT, left: { start: [BAR_BUTTON_IDS.sessions, 'plugin.gone'], end: [] } }
  expect(placedLayout(moved, registered).left).toEqual({ start: [BAR_BUTTON_IDS.sessions], end: [] })
})

it('sets every bar aside while a card fills the window, the canvas button too, and gives them back as they were (卡片实现规格 7)', async () => {
  const { runtime } = await mountShell()
  const { slots } = runtime
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.settings }, () => <button>Settings</button>)
  slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>)
  const view = runtime.renderRoot()
  const bars = () => [...view.container.querySelectorAll<HTMLElement>('[data-oa-bar]')]
    .map(bar => `${bar.dataset.oaBar ?? ''}${bar.dataset.oaHidden === undefined ? '' : ' hidden'}${bar.dataset.oaAside === undefined ? '' : ' aside'}`)
  const band = () => view.container.querySelectorAll('[data-window-drag]').length
  const insets = runtime.ctx.barInsets.getSnapshot()
  expect(bars()).toEqual(['top', 'right'])
  expect(band()).toBe(1)
  let giveBack = () => {}
  act(() => { giveBack = runtime.ctx.barsAside.setAside() })
  // Laid out where they are, so the bell's line still rolls out from its place; the top row moves the window no more.
  expect(bars()).toEqual(['top hidden aside', 'right hidden aside'])
  expect(band()).toBe(0)
  // What the bars take stays, so a bounded canvas's card area does not change under the card; the canvas's 隐藏边栏 too.
  expect(runtime.ctx.barInsets.getSnapshot()).toBe(insets)
  expect(runtime.ctx.barVisibility.getSnapshot().isHidden).toBe(false)
  act(() => { giveBack() })
  expect(bars()).toEqual(['top', 'right'])
  expect(band()).toBe(1)
  // Given back once, a second call does nothing to another holder.
  let other = () => {}
  act(() => { other = runtime.ctx.barsAside.setAside() })
  act(() => { giveBack() })
  expect(bars()).toEqual(['top hidden aside', 'right hidden aside'])
  act(() => { other() })
  expect(bars()).toEqual(['top', 'right'])
})

it('hides the bars but the canvas button, gives the canvas their room, and brings nothing out at the edges (S11 1.4 第 8 条)', async () => {
  const leftBar = {
    ...DEFAULT_BAR_LAYOUT, top: { start: [BAR_BUTTON_IDS.search], end: [] },
    left: { start: [BAR_BUTTON_IDS.sessions], end: [] },
  }
  const { runtime } = await mountShell()
  const arrangement = runtime.ctx.get('barArrangement') as BarArrangementService
  arrangement.provide({
    currentCanvas: createSnapshotStore('first'),
    getSnapshot: () => ({ layout: leftBar, isHidden: true }), subscribe: () => () => {}, setLayout: () => {}, setHidden: () => {},
  })
  const { slots } = runtime
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.search }, () => <button>Search</button>)
  slots.register({ name: BAR_BUTTON_SLOT, id: BAR_BUTTON_IDS.sessions }, () => <button>Sessions</button>)
  slots.register({ name: BAR_CANVAS_SLOT }, () => <button>Canvas</button>)
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const view = runtime.renderRoot()
  // Laid out where they would be, so the bell's line still rolls out from its place, but marked hidden.
  const bars = () => [...view.container.querySelectorAll<HTMLElement>('[data-oa-bar]')]
    .map(bar => `${bar.dataset.oaBar ?? ''}${bar.dataset.oaHidden === undefined ? '' : ' hidden'}:${bar.textContent}`)
  const frame = view.container.querySelector<HTMLElement>('[data-oa-bar="top"]')?.parentElement as HTMLElement
  const insets = () => ['--oa-bar-top', '--oa-clip-top', '--oa-bar-left', '--oa-clip-left'].map(name => frame.style.getPropertyValue(name))
  const hiddenBars = ['top hidden:CanvasSearch', 'left hidden:Sessions']
  expect(bars()).toEqual(hiddenBars)
  expect(insets()).toEqual(['40px', '38px', '0px', '0px'])
  for (const [x, y] of [[3, 400], [600, 20], [1020, 400], [600, 765]] as const) {
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y })) })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(bars()).toEqual(hiddenBars)
  }
  expect(insets()).toEqual(['40px', '38px', '0px', '0px'])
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
