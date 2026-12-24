// @vitest-environment jsdom
/** The rows of a component's page that follow the appearance settings, as the user has them, and the font list. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { act, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { AppearanceRuntime, ThemeRuntime, type ThemeSettings } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import { SETTINGS_PAGES } from '../src/contract.ts'
import { apply, inject } from '../src/client/index.ts'

const STORED: ThemeSettings = {
  preference: 'dark', allowedPreferences: ['dark'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 12, textFontFamily: '', codeFontFamily: '',
  codeTheme: 'one-dark-pro-flat', codeLineNumbers: true, codeWrap: false, overrides: {},
}
const ID = 'fixture.notes'

/** The families the measured computer has; every other name is as wide as the font of last resort. */
const HERE: Readonly<Record<string, number>> = { 'Menlo': 7, 'PingFang SC': 8, 'Futura': 9, 'PT Mono': 11 }

beforeEach(() => {
  window.localStorage.clear()
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('CSS', { escape: (value: string) => value, supports: () => false })
  const pen = {
    font: '',
    measureText(text: string) {
      const family = Object.keys(HERE).find(name => this.font.includes(`"${name}"`))
      const letter = family === undefined ? 5 : HERE[family] ?? 5
      const isNarrow = family === 'Futura' && text.startsWith('i')
      return { width: text.length * letter * (isNarrow ? 0.5 : 1) }
    },
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Page({ renderFactorySlot }: PropsRenderFactories): ReactNode {
  return renderFactorySlot('oa.settings.inherited', { id: ID, rows: [
    { item: 'codeTheme', name: 'Theme of notes' }, { item: 'codeFontFamily', name: 'Font of notes' },
    { item: 'codeFontSize', name: 'Size of notes' }, { item: 'codeWrap', name: 'Wrap notes' },
  ] })
}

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
  host.publish({ status: 'ready', value: { ...STORED, ...stored }, revision: 1, writable: true })
  const theme = new ThemeRuntime(ctx, host.scope)
  const appearance = new AppearanceRuntime(ctx, theme)
  ctx.provide('theme', theme)
  ctx.provide('appearance', appearance)
  appearance.register({ id: ID, label: () => 'Notes', settingsPage: 'fixture.page', items: ['codeTheme', 'codeFontFamily', 'codeFontSize', 'codeWrap'] })
  await runtime.declare({ 'oa.shell.bar.button': { kind: 'list', scope: 'root' }, 'shell.overlay': { kind: 'list', scope: 'root' } })
  await runtime.mount({ apply, inject })
  slots.inject('oa.settings.page', () => slots.register({ name: 'oa.settings.page', key: 'fixture.page' }, Page))
  ctx.settingsPanel.registerPage({ id: 'fixture.page', group: 'components', look: { icon: 'lucide/folder' }, label: () => 'Notes' })
  runtime.renderSlot('shell.overlay', {})
  act(() => { ctx.settingsPanel.open('fixture.page') })
  return { ctx, theme, appearance, host, status }
}

const rowOf = (name: string): HTMLElement => {
  const row = screen.getAllByRole('listitem').find(item => item.textContent?.startsWith(name))
  if (row === undefined) throw new Error(`no row ${name}`)
  return row
}

it('says what is followed, takes a value of its own, and follows again from the sentence and from the menu', async () => {
  const { theme, host } = await mount()
  const row = rowOf('Size of notes')
  expect(row.textContent).toContain('Follows Appearance (12 px)')
  expect(row.hasAttribute('data-inherited')).toBe(true)
  expect(within(row).queryByRole('button', { name: 'Follow again' })).toBeNull()
  const field = within(row).getByRole('spinbutton')
  fireEvent.change(field, { target: { value: '13' } })
  fireEvent.blur(field)
  expect(host.mutate).toHaveBeenLastCalledWith([{ op: 'set', path: ['overrides', ID, 'codeFontSize'], value: 13 }])
  expect(row.textContent).toContain('Set here; Appearance is 12 px')
  act(() => { void theme.setFontSize('code', 16) })
  expect(row.textContent).toContain('Set here; Appearance is 16 px')
  expect(within(row).getByRole<HTMLInputElement>('spinbutton').value).toBe('13')
  fireEvent.click(within(row).getByRole('button', { name: 'Follow again' }))
  expect(within(row).getByRole<HTMLInputElement>('spinbutton').value).toBe('16')
  fireEvent.click(within(rowOf('Wrap notes')).getByRole('switch'))
  fireEvent.contextMenu(rowOf('Wrap notes'))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Follow again' }))
  expect(rowOf('Wrap notes').textContent).toContain('Follows Appearance (Off)')
})

it('has following as the first choice of a list, checked until another is picked', async () => {
  const { appearance } = await mount()
  const field = within(rowOf('Theme of notes')).getByRole('button', { name: 'Theme of notes: One Dark Pro Flat' })
  fireEvent.click(field)
  const follow = await screen.findByRole('menuitemradio', { name: 'Follows Appearance (One Dark Pro Flat)' })
  expect(follow.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'GitHub Dark' }))
  expect(appearance.read(ID, 'codeTheme')).toMatchObject({ value: 'github-dark', isOwn: true })
  fireEvent.click(within(rowOf('Theme of notes')).getByRole('button', { name: 'Theme of notes: GitHub Dark' }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Follows Appearance (One Dark Pro Flat)' }))
  expect(appearance.read(ID, 'codeTheme').isOwn).toBe(false)
})

it('goes to the public row, which lights up', async () => {
  const { ctx } = await mount()
  const open = vi.spyOn(ctx.settingsPanel, 'open')
  fireEvent.click(within(rowOf('Size of notes')).getByRole('button', { name: 'Appearance' }))
  expect(open).not.toHaveBeenCalled()
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Appearance')
  act(() => { ctx.settingsPanel.open('fixture.page', 'codeFontSize') })
  expect(rowOf('Size of notes').hasAttribute('data-found')).toBe(true)
  fireEvent.animationEnd(rowOf('Size of notes'))
  expect(rowOf('Size of notes').hasAttribute('data-found')).toBe(false)
})

it('says what was not saved and tries it again', async () => {
  const { appearance, host } = await mount()
  host.mutate.mockResolvedValueOnce(false)
  fireEvent.click(within(rowOf('Wrap notes')).getByRole('switch'))
  expect((await screen.findByRole('alert')).textContent).toContain('Not saved')
  expect(appearance.read(ID, 'codeWrap').isOwn).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  expect(host.mutate.mock.calls).toEqual(Array.from({ length: 2 }, () => [[{ op: 'set', path: ['overrides', ID, 'codeWrap'], value: true }]]))
})

it('takes no change while the Host is away', async () => {
  const { status } = await mount()
  act(() => { status.set({ state: 'reconnecting', since: 0 }) })
  expect(screen.getByRole('alert').textContent).toContain('The backend is not connected')
  expect(rowOf('Size of notes').closest('[inert]')).not.toBeNull()
})

function allowFonts(state: PermissionState, families: readonly string[]) {
  const query = vi.fn(async () => families.map(family => ({ family })))
  vi.stubGlobal('queryLocalFonts', query)
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state }) } })
  onTestFinished(() => { Reflect.deleteProperty(navigator, 'permissions') })
  return query
}

const openFonts = () => { fireEvent.click(within(rowOf('Font of notes')).getByRole('button', { name: /^Font of notes/u })) }

it('lists the common fonts that are here and, for code, the installed ones of one width', async () => {
  allowFonts('granted', ['PT Mono', 'Futura', 'PT Mono', 'Menlo'])
  const { appearance } = await mount()
  openFonts()
  expect(await screen.findByText('Monospaced fonts on this computer')).toBeTruthy()
  expect(screen.getAllByRole('menuitemradio').map(item => item.textContent))
    .toEqual(['Follows Appearance (Built in)', 'Built in', 'Menlo', 'PT Mono'])
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'PT Mono' }))
  expect(appearance.read(ID, 'codeFontFamily').value).toBe('"PT Mono"')
})

it('asks the browser only on a press, and takes a written name of a font that is not here', async () => {
  const query = allowFonts('prompt', ['PT Mono'])
  const { appearance } = await mount()
  openFonts()
  const allow = await screen.findByRole('menuitem', { name: 'Allow' })
  expect(query).not.toHaveBeenCalled()
  fireEvent.click(allow)
  expect(await screen.findByRole('menuitemradio', { name: 'PT Mono' })).toBeTruthy()
  fireEvent.change(screen.getByPlaceholderText('Find a font, or write its name'), { target: { value: 'Berkeley Mono' } })
  fireEvent.click(screen.getByRole('menuitem', { name: 'Use “Berkeley Mono”' }))
  expect(appearance.read(ID, 'codeFontFamily').value).toBe('"Berkeley Mono"')
  expect(rowOf('Font of notes').textContent).toContain('This computer does not have this font')
  expect(rowOf('Font of notes').textContent).toContain('Follow again')
})

it('opens a page of the settings by its id', async () => {
  const { ctx } = await mount()
  act(() => { ctx.settingsPanel.open(SETTINGS_PAGES.terminal) })
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Terminal')
})
