// @vitest-environment jsdom
import { act } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime, themeSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { ShellLayout } from '../src/client/layout.ts'
import { apply, inject } from '../src/client/index.ts'
import { OPENATELIER_THEME_TOKENS, THEME_SOURCE } from '../src/client/theme-tokens.ts'
import { ISLAND_CANVAS_SLOT, ISLAND_ITEM_SLOT, ISLAND_ORDER, SHELL_STAGE_SLOT } from '../src/contract.ts'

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

async function mountShell() {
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
  const shell = await runtime.mount({ inject, apply })
  return { runtime, shell, overrideTokens, releasePalette }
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

it('renders the stage, ordered island, bottom and overlay without mounting the original panels', async () => {
  const { runtime } = await mountShell()
  const { slots } = runtime
  expect(slots.entries('root')).toHaveLength(1)
  expect(runtime.ctx.layout.panelInfo.getSnapshot().activePanelId).toBeNull()
  expect(slots.spec('main')).toBeUndefined()
  expect(slots.spec('sidebar')).toBeUndefined()
  expect(slots.spec('rightbar')).toBeUndefined()
  slots.register({ name: SHELL_STAGE_SLOT }, () => <div>Stage</div>)
  slots.register({ name: ISLAND_ITEM_SLOT, id: 'search', order: ISLAND_ORDER.search }, () => <button>Search</button>)
  slots.register({ name: ISLAND_ITEM_SLOT, id: 'sessions', order: ISLAND_ORDER.sessions }, () => <button>Sessions</button>)
  slots.register({ name: ISLAND_CANVAS_SLOT }, () => <button>Canvas</button>)
  slots.register({ name: 'shell.bottom' }, () => <div>Bottom</div>)
  slots.register({ name: 'shell.overlay', id: 'dialog' }, () => <div>Overlay</div>)
  const view = runtime.renderRoot()
  expect(view.container.textContent).toBe('StageCanvasSessionsSearchBottomOverlay')
  const island = view.container.querySelector('[data-oa-island]')
  const parts = [...island?.children ?? []].map(child => child.getAttribute('aria-hidden') === 'true' ? 'decoration' : child.textContent)
  // Grip, canvas, divider, then the ordered items (each slot renders inside one layout-neutral anchor).
  expect(parts).toEqual(['decoration', 'Canvas', 'decoration', 'SessionsSearch'])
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
