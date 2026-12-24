// @vitest-environment jsdom
/** The General page as the user has it, over the real language service. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime, type LocaleSettings } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime, stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { GeneralModel, type PowerSettings } from '../src/client/general-model.ts'
import { GeneralPage } from '../src/client/GeneralPage.tsx'
import { dictionaries, GENERAL_LOCALE } from '../src/client/locales.ts'
import type { DesktopBackgroundBridge, DesktopBackgroundState } from '../src/types.ts'

const CONNECTED: HostLinkStatus = { state: 'connected', since: 0 }

function desktopWith(initial: DesktopBackgroundState) {
  let state = initial
  let tell: (next: DesktopBackgroundState) => void = () => {}
  const change = (next: Partial<DesktopBackgroundState>): Promise<void> => {
    state = { ...state, ...next }
    tell(state)
    return Promise.resolve()
  }
  const bridge = {
    get: () => Promise.resolve(state),
    setOpenAtLogin: vi.fn((isOn: boolean) => change({ openAtLogin: isOn ? 'on' : 'off' })),
    setKeepsRunning: vi.fn((isOn: boolean) => change({ keepsRunning: isOn })),
    openLoginItems: vi.fn(() => Promise.resolve()),
    subscribe: (listener: (next: DesktopBackgroundState) => void) => {
      tell = listener
      return () => { tell = () => {} }
    },
  } satisfies DesktopBackgroundBridge
  return { bridge, change }
}

interface Setup {
  readonly desktop?: DesktopBackgroundBridge
  readonly canKeepAwake?: boolean
}

async function mountPage({ desktop, canKeepAwake = true }: Setup = {}) {
  vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots } = runtime
  const localeForm = stubConfigForm<LocaleSettings>()
  localeForm.publish({ status: 'ready', value: {}, revision: 1, writable: true })
  const locale = new LocaleRuntime(ctx, localeForm.scope)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const power = stubConfigForm<PowerSettings>()
  power.publish({ status: 'ready', value: { keepAwake: false }, revision: 1, writable: true })
  const link = createSnapshotStore<HostLinkStatus>(CONNECTED)
  const report = vi.fn()
  await runtime.declare({ [SETTINGS_PAGE_SLOT]: { kind: 'keyed', scope: 'root' } })
  await runtime.mount({
    inject: ['slots', 'locale'],
    apply(scope) {
      scope.effect(() => scope.locale.register(GENERAL_LOCALE, dictionaries))
      const model = new GeneralModel({
        locale, power: power.scope, link, desktop, report, readCanKeepAwake: () => Promise.resolve(canKeepAwake),
      })
      scope.effect(() => model.follow())
      scope.slots.register({
        name: SETTINGS_PAGE_SLOT, key: SETTINGS_PAGES.general, locale: GENERAL_LOCALE,
        inject: () => ({ model, hooks: { view: model.view } }),
      }, GeneralPage)
    },
  })
  runtime.renderSlot(SETTINGS_PAGE_SLOT, { hostId: 'host' as HostId, close: () => {} }, { entryKey: SETTINGS_PAGES.general })
  await act(() => Promise.resolve())
  return { localeForm, power, link, locale, report }
}

const row = (name: string): HTMLElement => {
  const found = screen.getByText(name).closest('li')
  if (found === null) throw new Error(`No row ${name}`)
  return found
}
const toggle = (name: string): HTMLElement => within(row(name)).getByRole('switch')
const KEEP_AWAKE = 'Keep the computer awake while tasks run'
const OPEN_AT_LOGIN = 'Open at login'
const KEEPS_RUNNING = 'Keep running after the window closes'

it('changes the language at once, and follows the system again from the button after the name', async () => {
  const { localeForm, locale } = await mountPage()
  fireEvent.click(screen.getByRole('button', { name: 'Language: Follow the system' }))
  expect(screen.getAllByRole('menuitemradio').map(item => item.textContent)).toEqual(['Follow the systemEnglish', '简体中文', 'English'])
  fireEvent.click(screen.getByRole('menuitemradio', { name: '简体中文' }))
  expect(screen.getByRole('button', { name: '界面语言: 简体中文' })).toBeDefined()
  expect(localeForm.set).toHaveBeenCalledWith('preference', 'zh')
  fireEvent.click(screen.getByRole('button', { name: '恢复默认：跟随系统' }))
  expect(locale.getSnapshot().active).toBe('en')
  expect(localeForm.unset).toHaveBeenCalledWith('preference')
  expect(screen.queryByRole('button', { name: /Restore default/ })).toBeNull()
})

it('goes back to the language before when the new one was not stored, and tries again', async () => {
  const { localeForm } = await mountPage()
  localeForm.set.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole('button', { name: 'Language: Follow the system' }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: '简体中文' }))
  await screen.findByText(/Not saved/)
  expect(screen.getByRole('button', { name: 'Language: Follow the system' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => { expect(screen.getByRole('button', { name: '界面语言: 简体中文' })).toBeDefined() })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps the computer of the backend awake, and says in a browser what only the desktop application does', async () => {
  const { power } = await mountPage()
  expect(row(KEEP_AWAKE).textContent).toContain('This is the computer the backend runs on')
  expect(row(OPEN_AT_LOGIN).textContent).toContain('Desktop app only')
  expect(row(KEEPS_RUNNING).textContent).toContain('Desktop app only')
  expect(screen.getAllByRole('switch')).toHaveLength(1)
  fireEvent.click(toggle(KEEP_AWAKE))
  expect(power.set).toHaveBeenCalledWith('keepAwake', true)
  act(() => { power.publish({ value: { keepAwake: true }, revision: 2 }) })
  expect(toggle(KEEP_AWAKE).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Restore default: Off' }))
  expect(power.unset).toHaveBeenCalledWith('keepAwake')
})

it('shows the switch as it was pressed while the Host stores it, and as it was when that failed', async () => {
  const { power } = await mountPage()
  const stored = Promise.withResolvers<boolean>()
  power.set.mockReturnValueOnce(stored.promise)
  fireEvent.click(toggle(KEEP_AWAKE))
  expect(toggle(KEEP_AWAKE).getAttribute('aria-checked')).toBe('true')
  stored.resolve(false)
  await screen.findByText(/Not saved/)
  expect(toggle(KEEP_AWAKE).getAttribute('aria-checked')).toBe('false')
})

it('offers no switch where the computer cannot be kept awake', async () => {
  await mountPage({ canKeepAwake: false })
  expect(row(KEEP_AWAKE).textContent).toContain('Not available')
  expect(screen.queryByRole('switch')).toBeNull()
})

it('says what opening at login and closing the window come to, each by the other', async () => {
  const { bridge } = desktopWith({ openAtLogin: 'off', keepsRunning: true })
  await mountPage({ desktop: bridge })
  expect(row(KEEP_AWAKE).textContent).not.toContain('backend')
  expect(row(OPEN_AT_LOGIN).textContent).toContain('No window')
  fireEvent.click(toggle(OPEN_AT_LOGIN))
  expect(toggle(OPEN_AT_LOGIN).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle(KEEPS_RUNNING))
  expect(row(KEEPS_RUNNING).textContent).toContain('Closing the window quits')
  expect(row(OPEN_AT_LOGIN).textContent).toContain('Opens a window')
  fireEvent.click(screen.getByRole('button', { name: 'Restore default: On' }))
  expect(bridge.setKeepsRunning).toHaveBeenLastCalledWith(true)
})

it('leads to the system settings while the login item is not allowed, and follows what is done there', async () => {
  const { bridge, change } = desktopWith({ openAtLogin: 'needs-approval', keepsRunning: true })
  await mountPage({ desktop: bridge })
  expect(row(OPEN_AT_LOGIN).textContent).toContain('macOS has not allowed it yet')
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
  expect(bridge.openLoginItems).toHaveBeenCalledOnce()
  act(() => { void change({ openAtLogin: 'on' }) })
  expect(toggle(OPEN_AT_LOGIN).getAttribute('aria-checked')).toBe('true')
})

it('says so when the desktop application refuses a change', async () => {
  const { bridge } = desktopWith({ openAtLogin: 'off', keepsRunning: true })
  bridge.setOpenAtLogin.mockRejectedValueOnce(new Error('the system did not take the change'))
  const { report } = await mountPage({ desktop: bridge })
  fireEvent.click(toggle(OPEN_AT_LOGIN))
  await screen.findByRole('button', { name: 'Try again' })
  expect(toggle(OPEN_AT_LOGIN).getAttribute('aria-checked')).toBe('false')
  expect(report).toHaveBeenCalledOnce()
})

it('takes no change while the backend is away', async () => {
  const { link } = await mountPage()
  act(() => { link.set({ state: 'reconnecting', since: 1 }) })
  expect(screen.getByRole('alert').textContent).toContain('The backend is not connected')
  expect(row(KEEP_AWAKE).closest('[inert]')).not.toBeNull()
  act(() => { link.set(CONNECTED) })
  expect(row(KEEP_AWAKE).closest('[inert]')).toBeNull()
})
