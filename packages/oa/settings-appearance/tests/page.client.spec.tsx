// @vitest-environment jsdom
/** The Appearance page as the user has it: the public settings, who set something else, and what cannot be picked or saved. */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { AppearanceRuntime, ThemeRuntime, type ThemeSettings } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { apply as applySettings, inject as injectSettings } from '@openatelier/settings/client'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import { apply, inject } from '../src/client/index.ts'

const STORED: ThemeSettings = {
  preference: 'dark', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 12,
  textFontFamily: '', codeFontFamily: '', codeTheme: 'one-dark-pro-flat', codeLineNumbers: true, codeWrap: false, overrides: {},
}

beforeEach(() => {
  window.localStorage.clear()
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('CSS', { escape: (value: string) => value, supports: () => false })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mount(stored: Partial<ThemeSettings> = {}) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  ctx.provide('pluginIcons', new PluginIconRegistry())
  slots.installLocale(locale)
  ctx.provide('shortcuts', { register: () => () => {}, registerModalKeys: () => () => {}, catalog: createSnapshotStore([]), platform: 'macos' } as never)
  ctx.provide('hosts', { local: 'mac', list: createSnapshotStore([{ id: 'mac', name: 'Mac', isLocal: true }]) } as never)
  const status = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  ctx.provide('hostStatus', { local: { status, reconnect: () => {} }, of: () => undefined } as never)
  const host = stubConfigForm<ThemeSettings>()
  host.publish({ status: 'ready', value: { ...STORED, ...stored }, base: { allowedPreferences: ['dark'] }, revision: 1, writable: true })
  const theme = new ThemeRuntime(ctx, host.scope)
  const appearance = new AppearanceRuntime(ctx, theme)
  runtime.releaseThemeSource()
  slots.provideRoot({ hooks: { theme: { getSnapshot: () => theme.getTheme(), subscribe: listener => ctx.on('theme/change', () => { listener() }) } } })
  ctx.provide('theme', theme)
  ctx.provide('appearance', appearance)
  await runtime.declare({ 'oa.shell.bar.button': { kind: 'list', scope: 'root' }, 'shell.overlay': { kind: 'list', scope: 'root' } })
  await runtime.mount({ apply: applySettings, inject: injectSettings })
  await runtime.mount({ apply, inject })
  runtime.renderSlot('shell.overlay', {})
  act(() => { ctx.settingsPanel.open('appearance') })
  return { ctx, theme, appearance, host, status }
}

const rowOf = (name: string): HTMLElement => {
  const row = screen.getAllByRole('listitem').find(item => item.textContent?.startsWith(name))
  if (row === undefined) throw new Error(`no row ${name}`)
  return row
}

it('changes each public setting, and gives the default back', async () => {
  const { theme } = await mount()
  const size = within(rowOf('Interface size')).getByRole('spinbutton')
  fireEvent.keyDown(size, { key: 'ArrowUp' })
  fireEvent.keyDown(size, { key: 'Enter' })
  expect(theme.getTheme().fontSizes.interface).toBe(14)
  fireEvent.click(within(rowOf('Interface size')).getByRole('button', { name: 'Restore default: 13 px' }))
  expect(theme.getTheme().fontSizes.interface).toBe(13)
  fireEvent.click(within(rowOf('Show line numbers')).getByRole('switch'))
  fireEvent.click(within(rowOf('Wrap long lines')).getByRole('switch'))
  expect(theme.getTheme().codeLook).toMatchObject({ lineNumbers: false, wrap: true })
  expect(within(rowOf('Show line numbers')).getByRole('button', { name: 'Restore default: On' })).toBeTruthy()
  fireEvent.click(within(rowOf('Code theme')).getByRole('button', { name: 'Code theme: One Dark Pro Flat' }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Vitesse Dark' }))
  expect(theme.getTheme().codeLook.theme).toBe('vitesse-dark')
})

it('offers the interface themes the deployment has, and says of the others that they come later', async () => {
  const { theme } = await mount()
  expect(rowOf('Interface theme').textContent).toContain('Only the dark theme')
  fireEvent.click(within(rowOf('Interface theme')).getByRole('button', { name: 'Interface theme: Dark' }))
  const light = await screen.findByRole('menuitemradio', { name: 'Light' })
  expect(light.getAttribute('aria-disabled')).toBe('true')
  expect(light.textContent).toContain('Later')
  fireEvent.click(light)
  expect(theme.getTheme().preference).toBe('dark')
})

it('names who set an item, three in the row and the rest in a list, and goes to their rows', async () => {
  const own = (codeFontSize: number) => ({ codeFontSize })
  const { ctx, appearance } = await mount({ overrides: { a: own(13), b: own(14), c: own(11), d: own(15), gone: own(16) } })
  expect(rowOf('Code size').textContent).not.toContain('Set separately')
  act(() => {
    for (const id of ['a', 'b', 'c', 'd']) {
      appearance.register({ id, label: () => `Card ${id}`, settingsPage: 'chat', items: ['codeFontSize'] })
    }
  })
  const row = rowOf('Code size')
  expect(row.textContent).toContain('Set separately: Card a (13 px)Card b (14 px)Card c (11 px)1 more')
  expect(rowOf('Text size').textContent).not.toContain('Set separately')
  fireEvent.click(within(row).getByRole('button', { name: '1 more' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Card d (15 px)' }))
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Chat')
  act(() => { ctx.settingsPanel.open('appearance') })
  fireEvent.click(within(rowOf('Code size')).getByRole('button', { name: 'Card a (13 px)' }))
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Chat')
})

it('shows code and a change under the name of the code theme', async () => {
  const { theme } = await mount()
  const preview = screen.getByRole('region', { name: 'Code preview' })
  expect(within(preview).getAllByText('One Dark Pro Flat')).toHaveLength(2)
  expect(preview.querySelector('[data-diff]')).not.toBeNull()
  act(() => { void theme.setCodeLook({ theme: 'min-dark' }) })
  expect(within(preview).getAllByText('Minimal Dark')).toHaveLength(2)
})

it('says what was not saved, tries again, and takes nothing while the Host is away', async () => {
  const { host, theme, status } = await mount()
  host.mutate.mockResolvedValueOnce(false)
  fireEvent.click(within(rowOf('Wrap long lines')).getByRole('switch'))
  expect((await screen.findByRole('alert')).textContent).toContain('Not saved')
  expect(theme.getTheme().codeLook.wrap).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  act(() => { status.set({ state: 'failed', since: 0, atStart: false }) })
  expect(screen.getByRole('alert').textContent).toContain('The backend is not connected')
  expect(rowOf('Code size').closest('[inert]')).not.toBeNull()
})

it('is found by the names of its rows and by what can be picked there', async () => {
  await mount()
  const search = (query: string) => {
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: query } })
    return screen.queryAllByRole('treeitem').map(item => item.getAttribute('aria-label'))
  }
  expect(search('line numbers')).toEqual(['System', 'Appearance'])
  expect(search('dark')).toEqual(['System', 'Appearance'])
  fireEvent.click(screen.getByRole('treeitem', { name: 'Appearance' }))
  expect(rowOf('Interface theme').hasAttribute('data-found')).toBe(true)
})
