// @vitest-environment jsdom
/** The about page as the user has it: in a browser, and in the desktop application with conversations at work. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ClientReleaseChange } from '@deepseek-ai/dsh-client-modules/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { DesktopUpdateControls, DesktopUpdateDetails } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES, type SettingsPage } from '@openatelier/settings/client/contract'
import { apply, inject } from '../src/client/index.ts'

async function mountPage(updates?: DesktopUpdateControls) {
  vi.stubGlobal('dshDesktop', updates === undefined ? undefined : { protocolVersion: 1, updates })
  onTestFinished(() => { vi.unstubAllGlobals() })
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, sessions } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const releaseMismatch = createSnapshotStore<ClientReleaseChange | undefined>(undefined)
  ctx.provide('modules', { entries: { releaseMismatch } } as never)
  const open = vi.fn()
  const unmark = vi.fn()
  const markPage = vi.fn((_pageId: string, _label: () => string) => unmark)
  const registerPage = vi.fn((_page: SettingsPage) => () => {})
  ctx.provide('settingsPanel', { open, registerPage, markPage })
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' } })
  await runtime.mount({ apply, inject })
  const show = (page: string) => { runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: page }) }
  return { ctx, sessions, releaseMismatch, open, markPage, unmark, registerPage, show }
}

const update = (): HTMLElement => {
  const card = document.querySelector<HTMLElement>('[data-oa-update]')
  if (card === null) throw new Error('no update card')
  return card
}

it('says in a browser that the page updates with its host, and offers to reload an old one', async () => {
  const { releaseMismatch, markPage, open, show } = await mountPage()
  show(SETTINGS_PAGES.about)
  expect(update().textContent).toContain('Web version, updates with its host')
  expect(within(update()).queryByRole('button')).toBeNull()
  expect(screen.getByRole('link').getAttribute('href')).toBe('https://github.com/WolffyCode/OpenAtelier')
  const page = { version: '0.3.0', commit: '1111111111aa' }
  act(() => { releaseMismatch.set({ page, previous: page, host: { version: '0.3.0', commit: '2222222222bb' } }) })
  expect(within(update()).getByRole('status').textContent).toBe('The host runs 2222222222 now')
  expect(within(update()).getByRole('button', { name: 'Reload' })).toBeTruthy()
  expect(markPage).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open source software used' }))
  expect(open).toHaveBeenCalledExactlyOnceWith('about.works')
})

it('lists the works of the NOTICE under the page, and the license texts on request', async () => {
  const { registerPage, show } = await mountPage()
  const [page] = registerPage.mock.calls[0] ?? []
  expect(page).toMatchObject({ id: 'about.works', parent: 'about', isUnlisted: true })
  Element.prototype.scrollIntoView = vi.fn()
  show('about.works')
  expect(await screen.findByText('DeepSeek Harness')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Show the full license texts' }))
  expect(screen.getByLabelText('License texts').textContent).toContain('Permission is hereby granted')
})

it('names the conversations at work before a restart, and follows them while it asks', async () => {
  const ready: DesktopUpdateDetails = { source: 'feed', phase: 'ready', version: '0.1.0', notes: '- Faster' }
  const install = vi.fn((_version: string, _mayInterrupt: boolean) => Promise.resolve('settled' as const))
  const { sessions, markPage, show } = await mountPage({
    status: () => Promise.resolve(ready), check: () => Promise.resolve(ready), open: () => Promise.resolve(),
    download: () => Promise.resolve(), cancelDownload: () => Promise.resolve(), revealApplication: () => Promise.resolve(),
    install, subscribe: () => () => {},
  })
  const login = await sessions.add({ id: 'login' })
  await sessions.updateSummary(login, { displayTitle: 'Fix the login', running: true })
  await sessions.updateSummary(await sessions.add({ id: 'icons' }), { displayTitle: 'Icons', running: true })
  show(SETTINGS_PAGES.about)
  fireEvent.click(await screen.findByRole('button', { name: 'Restart and install…' }))
  expect(markPage).toHaveBeenCalledExactlyOnceWith('about', expect.any(Function))
  const question = screen.getByRole('alertdialog', { name: 'Restart and install 0.1.0?' })
  expect(question.textContent).toContain('Chats that stop: 2')
  expect(question.textContent).toContain('Fix the login, Icons')
  expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Restart and install' }))
  await act(() => sessions.updateSummary(login, { running: false }))
  await waitFor(() => { expect(question.textContent).toContain('Chats that stop: 1') })
  expect(install).not.toHaveBeenCalled()
  fireEvent.click(within(question).getByRole('button', { name: 'Restart and install' }))
  expect(install).toHaveBeenCalledExactlyOnceWith('0.1.0', true)
  expect(screen.queryByRole('alertdialog')).toBeNull()
})
