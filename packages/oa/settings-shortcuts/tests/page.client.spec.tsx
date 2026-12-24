// @vitest-environment jsdom
/** The shortcuts page as the user has it, over the real shortcut service of a browser on a Mac. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import ShortcutsService, {
  type ShortcutBinding, type ShortcutCommandId, type ShortcutPlace,
} from '@deepseek-ai/dsh-client-shortcuts/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import { apply, inject } from '../src/client/index.ts'

const STORAGE_KEY = 'dsh.keybindings.v1'

beforeEach(() => {
  window.localStorage.clear()
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
  Element.prototype.scrollIntoView = vi.fn()
})

interface TestCommand {
  readonly id: string
  readonly label: string
  readonly code?: string
  readonly place?: ShortcutPlace
}

const COMMANDS: readonly TestCommand[] = [
  { id: 'test.search', label: 'Search', code: 'KeyF', place: { group: 'canvas', order: 1 } },
  { id: 'test.card', label: 'New card', code: 'KeyD', place: { group: 'canvas', order: 2 } },
  { id: 'test.path', label: 'Copy path', code: 'KeyC', place: { group: 'files', order: 1 } },
  { id: 'test.plugin', label: 'Plugin thing' },
]

async function mountPage(stored?: string) {
  if (stored !== undefined) window.localStorage.setItem(STORAGE_KEY, stored)
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const shortcuts = new ShortcutsService(ctx)
  const open = vi.fn()
  ctx.provide('settingsPanel', { open, registerPage: () => () => {} })
  const run = vi.fn()
  for (const { id, label, code, place } of COMMANDS) {
    const binding: ShortcutBinding | undefined = code === undefined ? undefined : { code, modifiers: ['primary', 'shift'] }
    shortcuts.register({
      id: id as ShortcutCommandId, label: () => label, aliases: [], ...place === undefined ? {} : { place },
      defaults: binding === undefined ? {} : { 'web:macos': binding },
      regions: ['page', 'editable'], modals: [], resolve: () => ({ status: 'handled', run: () => { run(id) } }),
    })
  }
  shortcuts.registerFixed({
    id: 'fixed.send' as ShortcutCommandId, label: () => 'Send now', keys: ['⌘', '↩'], group: 'input',
    bindings: [{ code: 'Enter', modifiers: ['meta'] }], place: { group: 'chat', order: 1 },
  })
  shortcuts.registerFixed({
    id: 'fixed.pan' as ShortcutCommandId, label: () => 'Move the canvas', keys: ['⇧', '⌘'], motion: () => 'drag', group: 'application',
    bindings: [], place: { group: 'pointer', order: 1 },
  })
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' } })
  await runtime.mount({ apply, inject })
  await waitFor(() => { expect(shortcuts.config.getSnapshot().status).not.toBe('loading') })
  runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: SETTINGS_PAGES.shortcuts })
  return { shortcuts, open, run }
}

const row = (id: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-oa-shortcut="${id}"]`)
  if (found === null) throw new Error(`No row ${id}`)
  return found
}
const keysOf = (id: string): string => [...row(id).querySelectorAll('kbd')].map(key => key.textContent).join('')
const listed = (): readonly string[] => [...document.querySelectorAll('[data-oa-shortcut]')].map(item => item.getAttribute('data-oa-shortcut') ?? '')
const keysButton = (id: string): HTMLElement => within(row(id)).getByRole('button', { name: /: / , pressed: false })
const note = (id: string): string => row(id).querySelector('[role=status]')?.textContent ?? ''
const press = (code: string, held: { meta?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean } = {}): boolean =>
  fireEvent.keyDown(document.activeElement ?? document.body, {
    code, key: code, metaKey: held.meta === true, shiftKey: held.shift === true, altKey: held.alt === true, ctrlKey: held.ctrl === true,
  })
const saved = (): unknown => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')
const change = async (id: string, code: string, held: Parameters<typeof press>[1]): Promise<void> => {
  fireEvent.click(keysButton(id))
  press(code, held)
  await waitFor(() => { expect(row(id).hasAttribute('data-recording')).toBe(false) })
}

it('lists every command in its group, the ones without a group before the mouse', async () => {
  await mountPage()
  expect([...document.querySelectorAll('h3')].map(title => title.textContent))
    .toEqual(['Canvas', 'Chat', 'File tree', 'Other', 'Mouse and trackpad'])
  expect(listed()).toEqual(['test.search', 'test.card', 'shortcuts.open', 'fixed.send', 'test.path', 'test.plugin', 'fixed.pan'])
  expect(row('fixed.pan').textContent).toBe('Move the canvas⇧⌘drag')
  expect(within(row('fixed.send')).queryByRole('button')).toBeNull()
  expect(row('test.plugin').textContent).toContain('No key')
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: /File tree/ }))
  expect(within(screen.getByRole('navigation')).getByRole('button', { name: /File tree/ }).getAttribute('aria-current')).toBe('true')
})

it('saves the next combination at once, marks the row, and gives the default back', async () => {
  const { run } = await mountPage()
  fireEvent.click(keysButton('test.card'))
  const frame = row('test.card').querySelector('[data-recording]')
  expect(note('test.card')).toContain('⌫')
  press('MetaLeft', { meta: true })
  expect(keysOf('test.card')).toBe('⌘')
  expect(frame?.hasAttribute('data-live')).toBe(true)
  expect(press('KeyK', { meta: true, shift: true })).toBe(false)
  await waitFor(() => { expect(row('test.card').hasAttribute('data-modified')).toBe(true) })
  expect(keysOf('test.card')).toBe('⇧⌘K')
  expect(saved()).toMatchObject({ profiles: { 'web:macos': { 'test.card': { code: 'KeyK', modifiers: ['shift', 'meta'] } } } })
  expect(run).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(keysButton('test.card'))
  fireEvent.click(within(row('test.card')).getByRole('button', { name: 'Restore default: ⇧⌘D' }))
  await waitFor(() => { expect(row('test.card').hasAttribute('data-modified')).toBe(false) })
  expect(saved()).toMatchObject({ profiles: { 'web:macos': {} } })
})

it('stops on Escape and on a press elsewhere, and Backspace leaves no key', async () => {
  await mountPage()
  fireEvent.click(keysButton('test.card'))
  press('Escape')
  expect(row('test.card').hasAttribute('data-recording')).toBe(false)
  fireEvent.click(keysButton('test.card'))
  fireEvent.pointerDown(screen.getByRole('searchbox'))
  expect(row('test.card').hasAttribute('data-recording')).toBe(false)
  expect(saved()).toBeNull()
  await change('test.card', 'Backspace', {})
  await waitFor(() => { expect(row('test.card').textContent).toContain('No key') })
  expect(saved()).toMatchObject({ profiles: { 'web:macos': { 'test.card': null } } })
})

it('says why a combination cannot be used and waits for another', async () => {
  await mountPage()
  fireEvent.click(keysButton('test.card'))
  const refused = (code: string, held: Parameters<typeof press>[1]): string => {
    press(code, held)
    expect(row('test.card').hasAttribute('data-recording')).toBe(true)
    return note('test.card')
  }
  expect(refused('KeyK', { shift: true })).toBe('Hold ⌘, ⌃, or ⌥ as well')
  expect(refused('KeyC', { meta: true })).toBe('⌘C is Copy. Pick another')
  expect(refused('KeyT', { meta: true, shift: true })).toBe('The browser needs ⇧⌘T itself. Pick another')
  expect(refused('Enter', { meta: true })).toBe('⌘↩ is “Send now”, which cannot be changed')
  expect(refused('IntlBackslash', { meta: true })).toBe('This key cannot be used. Pick another')
  press('KeyJ', { meta: true, alt: true })
  await waitFor(() => { expect(keysOf('test.card')).toBe('⌥⌘J') })
  expect(note('test.card')).toBe('')
})

it('asks before it takes a combination from another command, which is left without a key', async () => {
  await mountPage()
  fireEvent.click(keysButton('test.card'))
  press('KeyF', { meta: true, shift: true })
  expect(note('test.card')).toBe('⇧⌘F is “Search” now')
  expect(row('test.search').getAttribute('data-state')).toBe('asked')
  const take = within(row('test.card')).getByRole('button', { name: 'Take it' })
  expect(document.activeElement).toBe(take)
  fireEvent.click(within(row('test.card')).getByRole('button', { name: 'Pick another' }))
  expect(note('test.card')).toContain('Press the new keys')
  press('KeyF', { meta: true, shift: true })
  fireEvent.click(within(row('test.card')).getByRole('button', { name: 'Take it' }))
  await waitFor(() => { expect(keysOf('test.card')).toBe('⇧⌘F') })
  expect(row('test.search').textContent).toContain('No key')
  // Its own default is with another command now: giving it back asks the same.
  fireEvent.click(within(row('test.search')).getByRole('button', { name: 'Restore default: ⇧⌘F' }))
  expect(note('test.search')).toBe('⇧⌘F is “New card” now')
  fireEvent.click(within(row('test.search')).getByRole('button', { name: 'Take it' }))
  await waitFor(() => { expect(keysOf('test.search')).toBe('⇧⌘F') })
  expect(saved()).toMatchObject({ profiles: { 'web:macos': { 'test.card': null } } })
  expect(row('test.search').hasAttribute('data-modified')).toBe(false)
})

it('finds by name, by typed keys and by pressing them', async () => {
  await mountPage()
  const field = screen.getByRole<HTMLInputElement>('searchbox')
  const find = (query: string): readonly string[] => {
    fireEvent.change(field, { target: { value: query } })
    return listed()
  }
  expect(find('copy')).toEqual(['test.path'])
  expect(find('⇧⌘d')).toEqual(['test.card'])
  expect(find('cmd shift')).toEqual(['test.search', 'test.card', 'test.path', 'fixed.pan'])
  expect(find('zzz')).toEqual([])
  expect(screen.getByRole('status').textContent).toBe('Nothing uses zzz')
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(listed()).toHaveLength(7)
  fireEvent.click(screen.getByRole('button', { name: 'Find by key' }))
  press('Escape')
  fireEvent.click(screen.getByRole('button', { name: 'Find by key' }))
  press('ShiftLeft', { shift: true })
  expect(press('KeyF', { meta: true, shift: true })).toBe(false)
  expect(field.value).toBe('⇧⌘F')
  expect(listed()).toEqual(['test.search'])
  fireEvent.click(screen.getByRole('button', { name: 'Find by key' }))
  press('KeyJ', { meta: true })
  expect(screen.getByRole('status').textContent).toBe('Nothing uses ⌘J')
})

it('restores every default after asking, starting on the answer that changes nothing', async () => {
  await mountPage()
  expect(screen.queryByRole('button', { name: 'Restore all' })).toBeNull()
  await change('test.card', 'KeyK', { meta: true, shift: true })
  await change('test.plugin', 'KeyJ', { meta: true, shift: true })
  expect(await screen.findByText('2 changed')).toBeTruthy()
  expect(within(screen.getByRole('navigation')).getAllByRole('img', { name: 'Has changes' })).toHaveLength(2)
  const restoreAll = screen.getByRole('button', { name: 'Restore all' })
  fireEvent.click(restoreAll)
  const question = screen.getByRole('alertdialog')
  expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }))
  fireEvent.keyDown(question, { key: 'Escape' })
  expect(screen.queryByRole('alertdialog')).toBeNull()
  fireEvent.click(restoreAll)
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Restore' }))
  await waitFor(() => { expect(screen.queryByText('2 changed')).toBeNull() })
  expect(keysOf('test.card')).toBe('⇧⌘D')
})

it('keeps the old key when saving fails and saves again on request', async () => {
  await mountPage()
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  await change('test.card', 'KeyK', { meta: true, shift: true })
  await waitFor(() => { expect(note('test.card')).toContain('Not saved') })
  expect(keysOf('test.card')).toBe('⇧⌘D')
  full.mockRestore()
  fireEvent.click(within(row('test.card')).getByRole('button', { name: 'Try again' }))
  await waitFor(() => { expect(keysOf('test.card')).toBe('⇧⌘K') })
  expect(note('test.card')).toBe('')
})

it('locks the rows over preferences it cannot read until they are repaired', async () => {
  await mountPage('{broken')
  expect(screen.getByRole('alert').textContent).toContain('The shortcuts file is damaged; the default keys are in use')
  // A browser keeps no file to open.
  expect(screen.queryByRole('button', { name: 'Open file' })).toBeNull()
  expect(document.querySelector('[data-locked]')?.hasAttribute('inert')).toBe(true)
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 1, profiles: { 'web:macos': { 'test.card': null } } }))
  fireEvent.click(screen.getByRole('button', { name: 'Read again' }))
  await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  expect(row('test.card').textContent).toContain('No key')
})

it('opens the settings on the page by its command, also over the settings, and forgets an unfinished change', async () => {
  const { shortcuts, open } = await mountPage()
  const id = 'shortcuts.open' as ShortcutCommandId
  const context = { region: 'page', target: null } as const
  expect(shortcuts.run(id, { ...context, modal: 'settings' }).status).toBe('handled')
  expect(open).toHaveBeenCalledExactlyOnceWith('shortcuts')
  expect(shortcuts.run(id, { ...context, modal: 'other' }).status).toBe('pass')
  fireEvent.click(keysButton('test.card'))
  cleanup()
  expect(press('KeyK', { meta: true, shift: true })).toBe(true)
  expect(saved()).toBeNull()
})
