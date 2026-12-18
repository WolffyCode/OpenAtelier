// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { ShortcutCatalogEntry, ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { apply, inject } from '../src/client/index.ts'

async function mountPanel(allowed = true) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const copy = { title: 'Settings', close: 'Close', 'shortcut.open': 'Open settings' }
  locale.register('settings', 'en', copy)
  const unregister = vi.fn()
  const register = vi.fn((_command: ShortcutCommand) => unregister)
  const catalog = createSnapshotStore<readonly ShortcutCatalogEntry[]>([openEntry(['⌘', ','])])
  ctx.provide('shortcuts', { register, catalog } as never)
  const grant = vi.spyOn(ctx.remoteAccess, 'whenAccess')
  if (!allowed) grant.mockImplementation(() => () => {})
  await runtime.declare({
    'oa.shell.bar.button': { kind: 'list', scope: 'root' },
    'shell.overlay': { kind: 'list', scope: 'root' },
  })
  slots.registerFactory({
    name: 'settings.section.view', scope: 'root',
    children: { 'settings.section': { kind: 'list', scope: 'root' } },
  }, ({ id, close, renderSlot }) => renderSlot('settings.section', { close }, { only: id }))
  slots.register({ name: 'settings.section', id: 'models', label: 'Models', order: 10 },
    ({ close }) => <button onClick={close}>Save model</button>)
  slots.register({ name: 'settings.section', id: 'general', label: 'General', order: 0 },
    () => <p>Preferences</p>)
  const plugin = await runtime.mount({ apply, inject })
  runtime.renderSlot('oa.shell.bar.button', { edge: 'top', segment: 'end' })
  runtime.renderSlot('shell.overlay', {})
  return { ctx, runtime, plugin, register, unregister, grant, catalog }
}

/** The catalog row of the open command, bound to the given keys. */
function openEntry(keys: readonly string[]): ShortcutCatalogEntry {
  return {
    id: 'settings.open' as ShortcutCommandId, label: 'Open settings', aliases: [], keys, aria: undefined,
    binding: null, modified: false, conflicts: [], issue: null,
  }
}

it('names the gear and its effective keys in a tooltip, following a rebinding', async () => {
  const { catalog } = await mountPanel()
  const gear = screen.getByRole('button', { name: 'Settings' })
  expect(gear.getAttribute('title')).toBeNull()
  fireEvent.keyDown(document.body, { key: 'Tab' })
  fireEvent.focus(gear)
  expect(screen.getByRole('tooltip', { name: 'Settings ⌘ ,' })).toBeTruthy()
  act(() => { catalog.set([openEntry(['⌘', '⇧', 'S'])]) })
  expect(screen.getByRole('tooltip', { name: 'Settings ⌘ ⇧ S' })).toBeTruthy()
})

it('opens general first, renders the selected plugin, resumes it and allows direct navigation', async () => {
  const { ctx } = await mountPanel()
  const gear = screen.getByRole('button', { name: 'Settings' })
  fireEvent.click(gear)
  const dialog = screen.getByRole('dialog', { name: 'Settings' })
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(dialog.dataset.shortcutModal).toBe('settings')
  expect(within(dialog).getByText('Preferences')).toBeTruthy()
  const rows = within(dialog).getByRole('navigation')
  expect(within(rows).getAllByRole('button').map(row => row.textContent)).toEqual(['General', 'Models'])
  fireEvent.click(within(rows).getByText('Models'))
  fireEvent.click(screen.getByText('Save model'))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(gear)
  expect(screen.getByText('Save model')).toBeTruthy()
  act(() => { ctx.settingsPanel.open('general') })
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  act(() => { ctx.settingsPanel.open('models') })
  expect(screen.getByText('Save model')).toBeTruthy()
})

it('publishes no panel or commands without settings access', async () => {
  const { ctx, grant, register } = await mountPanel(false)
  expect(grant).toHaveBeenCalledWith('settings/describe', expect.any(Function))
  expect(ctx.get('settingsPanel')).toBeUndefined()
  expect(register).not.toHaveBeenCalled()
  expect(screen.queryByRole('button')).toBeNull()
})

it('routes the menu and shortcuts through the same modal and releases registrations', async () => {
  const { ctx, register, unregister, plugin } = await mountPanel()
  const command = register.mock.calls[0]![0]
  expect(command.id).toBe('settings.open')
  expect(command.defaults['desktop:macos']).toEqual({ code: 'Comma', modifiers: ['primary'] })
  expect(command.defaults['web:macos']).toEqual({ code: 'Comma', modifiers: ['primary', 'alt'] })
  const resolve = (modal: string | null) => command.resolve({ region: 'page', source: 'menu', modal, target: null })
  expect(resolve('other').status).toBe('blocked')
  const open = resolve(null)
  if (open.status !== 'handled') throw new Error('Menu command unavailable')
  act(() => { open.run() })
  expect(screen.getByRole('dialog')).toBeTruthy()
  const toggle = resolve('settings')
  if (toggle.status !== 'handled') throw new Error('Settings toggle unavailable')
  act(() => { toggle.run() })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await plugin.dispose()
  expect(unregister).toHaveBeenCalledTimes(1)
  expect(ctx.get('settingsPanel')).toBeUndefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

it('shows onboarding in order only when ready with no command target or a blank target', async () => {
  const { ctx, runtime } = await mountPanel()
  const { sessions, slots } = runtime
  const sessionId = await sessions.add({ id: 'chat' })
  const surfaces = ctx.uiSession.surfaces
  const commandInstance = createSnapshotStore<string | undefined>('card')
  const releaseOwner = surfaces.registerFocusOwner({ commandInstance })
  const release = surfaces.register({ sessionId, element: document.createElement('div'), kind: 'embedded', instance: 'card' })
  onTestFinished(() => {
    release()
    releaseOwner()
  })
  act(() => {
    slots.register({ name: 'settings.onboarding', id: 'last', order: 10 }, () => <p>Last</p>)
    slots.register({ name: 'settings.onboarding', id: 'first', order: 0 }, ({ complete, openSection }) =>
      <button onClick={() => {
        complete()
        openSection('models')
      }}>Configure</button>)
  })
  expect(screen.queryByText('Configure')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  await sessions.updateSummary(sessionId, { blank: true })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByText('Configure'))
  expect(screen.getByText('Last')).toBeTruthy()
  fireEvent.click(screen.getByText('Save model'))
  await sessions.updateSummary(sessionId, { blank: false })
  expect(screen.queryByText('Last')).toBeNull()
  const ready = sessions.list.getSnapshot()
  act(() => {
    sessions.list.set({ ...ready, phase: 'pending' })
    commandInstance.set(undefined)
  })
  expect(screen.queryByText('Configure')).toBeNull()
  act(() => { sessions.list.set(ready) })
  expect(screen.getByText('Configure')).toBeTruthy()
})
