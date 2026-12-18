// @vitest-environment jsdom
import { syncedConfig } from '@deepseek-ai/dsh-client-test-runtime'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { bindSnapshotSelector, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ShortcutRegistry } from '../../shortcuts/src/client/registry.ts'
import type { ShortcutCatalogEntry, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createMenuStore } from '../src/client/store.ts'
import { MenuOverlay } from '../src/client/View.tsx'
import { apply, inject } from '../src/client/index.ts'
import type { ContextMenuTarget } from '../src/client/types.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('renders legacy Session actions before data contributions and restores More focus after dismissal', async () => {
  const store = createMenuStore().create(), run = vi.fn()
  const close = () => { store.actions.close() }
  const useStore = bindSnapshotSelector(store)
  const view = render(<>
    <button onClick={() => { store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, undefined) }}>More</button>
    <MenuOverlay t={key => key === 'back' ? 'Back' : 'Failed'} useCatalog={select => select([])} useStore={useStore} actions={store.actions} close={close} select={run}
      renderSlot={(_key, owner: object) => {
        const { target, dismiss } = owner as { target: ContextMenuTarget; dismiss: () => void }
        return <MenuItemButton onSelect={() => {
          if (target.kind === 'session') run(target.value.sessionId)
          dismiss()
        }}>Export</MenuItemButton>
      }} />
  </>)
  const trigger = view.getByRole('button', { name: 'More' })
  trigger.focus(); fireEvent.click(trigger)
  await waitFor(() =>{  expect(view.getByRole('menuitem', { name: 'Export' })).toBe(document.activeElement) })
  fireEvent.click(view.getByRole('menuitem', { name: 'Export' }))
  await waitFor(() =>{  expect(document.activeElement).toBe(trigger) })
  expect(run).toHaveBeenCalledExactlyOnceWith('clicked')
  expect(view.queryByRole('menu')).toBeNull()
  fireEvent.click(trigger)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(view.queryByRole('menu')).toBeNull()
  fireEvent.click(trigger)
  fireEvent.pointerDown(document.body)
  expect(view.queryByRole('menu')).toBeNull()
})

it('draws no line at the top of a menu or a submenu, and keeps the one that parts the footer from what is above', async () => {
  const store = createMenuStore().create()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, undefined)
  // The group a contribution leads off with may be the only one on this target (卡片公共 alone on a card's header).
  store.actions.items([
    { id: 'pin', label: 'Pin', separatorBefore: true, headingBefore: { label: 'Whole card' } },
    { id: 'move', label: 'Move to', children: [{ id: 'here', label: 'Here', separatorBefore: true }, { id: 'there', label: 'There' }] },
    { id: 'archive', label: 'Archive', separatorBefore: true, afterContent: true },
  ])
  const view = render(<MenuOverlay t={key => key} useCatalog={select => select([])} useStore={bindSnapshotSelector(store)}
    actions={store.actions} close={() => { store.actions.close() }} select={vi.fn()} renderSlot={() => null} />)
  const menu = view.getByRole('menu')
  expect(menu.textContent).toMatch(/^Whole cardPin/u)
  expect(view.getAllByRole('separator')).toHaveLength(1)
  fireEvent.click(view.getByRole('menuitem', { name: 'Move to' }))
  await view.findByRole('menuitem', { name: 'Here' })
  expect(view.getAllByRole('separator')).toHaveLength(1)
})

it('draws a heading above the action that starts a group and a check on the checked one', () => {
  const store = createMenuStore().create()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, 264)
  store.actions.items([
    { id: 'first', label: 'First', headingBefore: { label: 'Three tabs', icon: { key: 'glyph', value: 'tabs' }, detail: 'Every tab of this card' }, checked: true },
    { id: 'second', label: 'Second', checked: false },
    { id: 'third', label: 'Third', separatorBefore: true, headingBefore: { label: 'More' } },
  ])
  const renderSlot = (key: string, owner: object) => key === 'contextMenu.icon'
    ? <i data-testid="heading-glyph" data-value={(owner as { icon: { value?: string } }).icon.value} />
    : null
  const view = render(<MenuOverlay t={key => key} useCatalog={select => select([])} useStore={bindSnapshotSelector(store)}
    actions={store.actions} close={() => { store.actions.close() }} select={vi.fn()} renderSlot={renderSlot} />)
  const menu = view.getByRole('menu')
  expect(menu.textContent).toMatch(/^Three tabsFirst.*SecondMoreThird$/u)
  // The heading's glyph is drawn by the icon renderer; what the group is for waits in its tooltip, not on the row.
  expect(view.getByTestId('heading-glyph').dataset.value).toBe('tabs')
  expect(menu.textContent).not.toContain('Every tab of this card')
  // The widest least width the target's contributions asked for.
  expect(menu.style.getPropertyValue('--dsh-menu-min-width')).toBe('264px')
  expect(view.getAllByRole('separator')).toHaveLength(1)
  expect(view.getByRole('menuitemradio', { name: 'First' }).getAttribute('aria-checked')).toBe('true')
  expect(view.getByRole('menuitemradio', { name: 'First' }).querySelector('svg')).not.toBeNull()
  expect(view.getByRole('menuitemradio', { name: 'Second' }).getAttribute('aria-checked')).toBe('false')
  expect(view.getByRole('menuitemradio', { name: 'Second' }).querySelector('svg')).toBeNull()
  // An action that is no choice stays a plain item.
  expect(view.getByRole('menuitem', { name: 'Third' }).hasAttribute('aria-checked')).toBe(false)
})

it('ends the menu at the point when the point asks for its right edge, and starts it there otherwise', () => {
  const store = createMenuStore().create()
  const view = render(<MenuOverlay t={key => key} useCatalog={select => select([])} useStore={bindSnapshotSelector(store)}
    actions={store.actions} close={() => { store.actions.close() }} select={vi.fn()} renderSlot={() => null} />)
  const target: ContextMenuTarget = { kind: 'session', value: { sessionId: brandString<SessionId>('a'), displayTitle: 'A' } }
  act(() => { store.actions.open(target, { x: 950, y: 120, align: 'end' }, undefined) })
  act(() => { store.actions.items([{ id: 'one', label: 'One' }]) })
  expect(view.getByRole('menu').dataset.anchorAlign).toBe('end')
  act(() => { store.actions.open(target, { x: 50, y: 120 }, undefined) })
  act(() => { store.actions.items([{ id: 'one', label: 'One' }]) })
  expect(view.getByRole('menu').dataset.anchorAlign).toBe('start')
})

it('writes why a greyed action cannot run on its right instead of its keys, and a note in their place', () => {
  const store = createMenuStore().create(), select = vi.fn()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, undefined)
  const command = 'demo.split' as ShortcutCommandId
  store.actions.items([
    { id: 'split', label: 'Split', commandId: command, disabled: true, disabledReason: 'Only one tab' },
    { id: 'links', label: 'Links…', note: '2 linked' },
  ])
  const catalog: ShortcutCatalogEntry[] = [{
    id: command, label: 'Split', aliases: [], keys: ['⌘', 'K'], aria: 'Meta+K', binding: null, modified: false, conflicts: [], issue: null,
  }]
  const view = render(<MenuOverlay t={key => key} useCatalog={pick => pick(catalog)} useStore={bindSnapshotSelector(store)}
    actions={store.actions} close={() => { store.actions.close() }} select={select} renderSlot={() => null} />)
  const split = view.getByRole('menuitem', { name: /Split/u })
  expect(split.textContent).toBe('SplitOnly one tab')
  expect(split.getAttribute('aria-disabled')).toBe('true')
  expect(document.getElementById(split.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Only one tab')
  fireEvent.click(split)
  expect(select).not.toHaveBeenCalled()
  expect(view.getByRole('menuitem', { name: /Links/u }).textContent).toBe('Links…2 linked')
})

it('draws a note as a small tag when the action asks for it, unlike a plain note', () => {
  const store = createMenuStore().create()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, undefined)
  store.actions.items([
    { id: 'last', label: 'Fix login', note: 'Last used', noteStyle: 'tag' },
    { id: 'links', label: 'Links…', note: '2 linked' },
  ])
  const view = render(<MenuOverlay t={key => key} useCatalog={pick => pick([])} useStore={bindSnapshotSelector(store)}
    actions={store.actions} close={() => { store.actions.close() }} select={vi.fn()} renderSlot={() => null} />)
  const tag = view.getByText('Last used')
  const plain = view.getByText('2 linked')
  expect(view.getByRole('menuitem', { name: /Fix login/u }).textContent).toBe('Fix loginLast used')
  expect(tag.className).not.toBe(plain.className)
  expect(tag.className).toMatch(/noteTag/u)
})

it('draws a hint after a line as faint words that are no row: out of the keyboard walk, picking it does nothing', () => {
  const store = createMenuStore().create(), select = vi.fn()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, undefined)
  store.actions.items([
    { id: 'gear', label: 'Settings' },
    { id: 'why', label: 'Widen the window and they go back to the bar', hint: true, separatorBefore: true },
  ])
  const view = render(<MenuOverlay t={key => key} useCatalog={pick => pick([])} useStore={bindSnapshotSelector(store)}
    actions={store.actions} close={() => { store.actions.close() }} select={select} renderSlot={() => null} />)
  expect(view.getAllByRole('menuitem').map(row => row.textContent)).toEqual(['Settings'])
  const hint = view.getByText('Widen the window and they go back to the bar')
  expect(hint.getAttribute('role')).toBe('presentation')
  expect(view.getAllByRole('separator')).toHaveLength(1)
  fireEvent.click(hint)
  expect(select).not.toHaveBeenCalled()
})

it('renders disabled, grouped and nested data actions and keeps feedback after menu dismissal', () => {
  vi.useFakeTimers()
  const store = createMenuStore().create(), select = vi.fn()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('clicked'), displayTitle: 'Clicked' } }, { x: 20, y: 30 }, undefined)
  store.actions.items([
    { id: 'plain', label: 'Open' },
    { id: 'blocked', label: 'Unavailable', disabled: true, danger: true, separatorBefore: true },
    { id: 'parent', label: 'Export', children: [{ id: 'child', label: 'Original' }, { id: 'other', label: 'Other', separatorBefore: true }] },
    { id: 'footer', label: 'Folder', afterContent: true },
  ])
  const view = render(<MenuOverlay t={key => key === 'back' ? 'Back' : 'Failed'} useCatalog={select => select([])} useStore={bindSnapshotSelector(store)} actions={store.actions}
    close={() => { store.actions.close() }} select={select} renderSlot={() => null} />)
  expect(view.getByRole('menuitem', { name: 'Unavailable' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(view.getByRole('menuitem', { name: 'Open' }))
  expect(select).toHaveBeenCalledWith('plain')
  fireEvent.click(view.getByRole('menuitem', { name: 'Export' }))
  expect(view.getAllByRole('separator')).toHaveLength(2)
  fireEvent.click(view.getByRole('menuitem', { name: 'Original' }))
  expect(select).toHaveBeenCalledWith('child')
  act(() => { store.actions.exit(true) })
  expect(document.querySelector('[data-menu-phase="replace"]')).not.toBeNull()
  act(() => { store.actions.exit(false) })
  expect(document.querySelector('[data-menu-phase="dismiss"]')).not.toBeNull()
  const reveal = vi.fn()
  act(() => { store.actions.close(); store.actions.notify({ id: 1, text: 'Saved', success: true,
    action: { label: 'Show in Finder', onClick: reveal } }) })
  expect(view.queryByRole('menu')).toBeNull()
  expect(view.getByRole('alert').textContent).toBe('SavedShow in Finder')
  fireEvent.click(view.getByRole('button', { name: 'Show in Finder' }))
  expect(reveal).toHaveBeenCalledOnce()
  act(() => { store.actions.notify({ id: 2, text: 'Copy failed', success: false }) })
  expect(view.getByRole('alert').textContent).toBe('Copy failed')
  expect(view.queryByRole('button', { name: 'Show in Finder' })).toBeNull()
  act(() => { vi.advanceTimersByTime(4000) })
  expect(view.queryByRole('alert')).toBeNull()
})

function PluginIcon({ icon }: PropsRuntime<'contextMenu.icon'>) {
  return <img data-testid="plugin-icon" src={icon.src} alt="" />
}

it('dispatches captured icon keys in rows, submenus and footers and retires renderer registrations on unload', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.root.declare({ 'shell.overlay': { kind: 'list', scope: 'root' } }, ({ renderSlot }) =>
    <>{renderSlot('shell.overlay', {})}</>)
  const menuPlugin = await runtime.mount({ inject, apply }, syncedConfig({ resolutionTimeoutMs: 1000 }))
  const run = vi.fn()
  const contribution = await runtime.mount({ inject: ['contextMenus'], apply(ctx) {
    ctx.effect(() => ctx.contextMenus.register({ id: 'icons', target: 'session', order: 0, resolve: () => [
      { id: 'row', label: 'Open', icon: { key: 'example.icon', src: '/captured.png' }, run },
      { id: 'parent', label: 'Export', children: [{ id: 'child', label: 'Original', icon: { key: 'example.icon' } }] },
      { id: 'footer', label: 'Footer', afterContent: true, icon: { key: 'example.icon' } },
    ] }))
  } })
  const icons = await runtime.mount({ inject: ['slots'], apply(ctx) {
    ctx.slots.inject('contextMenu.icon', function* () {
      yield ctx.slots.register({ name: 'contextMenu.icon', key: 'example.icon' }, PluginIcon)
      yield ctx.slots.register({ name: 'contextMenu.icon', key: 'example.unused' }, () => <span>Unused icon</span>)
    })
  } })
  const view = runtime.renderRoot()
  const open = () => { runtime.ctx.contextMenus.open({ kind: 'session', value: {
    sessionId: brandString<SessionId>('icons'), displayTitle: 'Icons',
  } }, { x: 20, y: 30 }) }
  act(open)
  await waitFor(() => { expect(view.getAllByTestId('plugin-icon')).toHaveLength(2) })
  expect(view.getByRole('menuitem', { name: 'Open' }).querySelector('img')?.getAttribute('src')).toBe('/captured.png')
  expect(view.queryByText('Unused icon')).toBeNull()
  fireEvent.click(view.getByRole('menuitem', { name: 'Export' }))
  expect(view.getByRole('menuitem', { name: 'Original' }).querySelector('img')).not.toBeNull()
  await icons.dispose()
  expect(view.queryAllByTestId('plugin-icon')).toHaveLength(0)
  fireEvent.click(view.getByRole('menuitem', { name: 'Open' }))
  expect(run).toHaveBeenCalledOnce()
  await contribution.dispose()
  await menuPlugin.dispose()
  expect(runtime.slots.spec('contextMenu.icon')).toBeUndefined()
})

it('tracks configured shortcuts for nested and footer actions without invoking command dispatch', () => {
  const shortcuts = new ShortcutRegistry('desktop', 'macos')
  const commandId = 'session.rename' as ShortcutCommandId
  const resolveCommand = vi.fn(() => ({ status: 'pass' as const }))
  const remove = shortcuts.register({ id: commandId, label: () => 'Rename', aliases: [],
    defaults: { 'desktop:macos': { code: 'KeyG', modifiers: ['primary', 'alt'] } },
    regions: ['page'], modals: [], resolve: resolveCommand })
  const store = createMenuStore().create()
  store.actions.open({ kind: 'session', value: { sessionId: brandString<SessionId>('captured'), displayTitle: 'Captured' } }, { x: 30, y: 40 }, undefined)
  store.actions.items([
    { id: 'rename', label: 'Rename', commandId },
    { id: 'missing', label: 'Unknown command', commandId: 'absent' as ShortcutCommandId },
    { id: 'parent', label: 'Submenu', children: [{ id: 'nested', label: 'Nested', commandId }] },
    { id: 'footer', label: 'Footer', commandId, afterContent: true },
  ])
  const select = vi.fn()
  const view = render(<MenuOverlay t={key => key === 'back' ? 'Back' : 'Failed'} useStore={bindSnapshotSelector(store)} actions={store.actions}
    useCatalog={bindSnapshotSelector(shortcuts.catalog)} close={vi.fn()} select={select} renderSlot={() => null} />)
  const item = view.getByRole('menuitem', { name: 'Rename' })
  expect(item.getAttribute('aria-keyshortcuts')).toBe('Alt+Meta+G')
  expect(view.getByRole('menuitem', { name: 'Unknown command' }).getAttribute('aria-keyshortcuts')).toBeNull()
  act(() => { shortcuts.configure({ ...shortcuts.config.getSnapshot(), revision: 'custom' as never,
    document: { schemaVersion: 2, profiles: { 'desktop:macos': { 'session.rename': { code: 'KeyR', modifiers: ['primary', 'shift'] } } } } }) })
  expect(item.getAttribute('aria-keyshortcuts')).toBe('Shift+Meta+R')
  expect(view.getByRole('menuitem', { name: 'Footer' }).getAttribute('aria-keyshortcuts')).toBe('Shift+Meta+R')
  fireEvent.click(view.getByRole('menuitem', { name: 'Submenu' }))
  expect(view.getByRole('menuitem', { name: 'Nested' }).getAttribute('aria-keyshortcuts')).toBe('Shift+Meta+R')
  act(() => { shortcuts.configure({ ...shortcuts.config.getSnapshot(), revision: 'unbound' as never,
    document: { schemaVersion: 2, profiles: { 'desktop:macos': { 'session.rename': null } } } }) })
  expect(item.getAttribute('aria-keyshortcuts')).toBeNull()
  expect(item.querySelector('kbd')).toBeNull()
  act(remove)
  expect(item.getAttribute('aria-keyshortcuts')).toBeNull()
  fireEvent.click(item)
  expect(select).toHaveBeenCalledWith('rename')
  expect(resolveCommand).not.toHaveBeenCalled()
})
