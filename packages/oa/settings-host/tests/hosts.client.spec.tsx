// @vitest-environment jsdom
/** The host switch and the Overview page as the user has them, with this computer and a second one put in. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { HostComputer, HostEntry, HostId, HostLink, HostLinkStatus, HostLook } from '@openatelier/hosts/client/contract'
import { SETTINGS_HOST_SLOT, SETTINGS_PAGE_SLOT, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { apply, inject } from '../src/client/index.ts'

const MAC = 'mac' as HostId
const MINI = 'mini' as HostId
const CONNECTED: HostLinkStatus = { state: 'connected', since: 0 }
const COMPUTERS: Readonly<Record<string, HostComputer>> = {
  mac: {
    system: 'macos', systemVersion: '26.5', processor: 'Apple M4 Pro', memoryBytes: 48 * 2 ** 30, version: '0.1.0',
    dataFolder: '/Users/me/.oa/alpha', homeFolder: '/Users/me',
  },
  mini: { system: 'linux', dataFolder: '/srv/oa', homeFolder: '/home/me' },
}

const linkWith = (status: HostLinkStatus, restart?: () => void) => {
  const store = createSnapshotStore(status)
  const reconnect = vi.fn()
  return { store, reconnect, link: { status: store, reconnect, restart } satisfies HostLink }
}

async function mount({ isDesktop = true, count = 2 } = {}) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, sessions } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const restart = vi.fn()
  const own = linkWith(CONNECTED, isDesktop ? restart : undefined)
  const other = linkWith({ state: 'connected', since: 0, latencyMs: 12 })
  const extra = Array.from({ length: count - 2 }, (_, index): HostEntry => ({
    id: `x${String(index)}` as HostId, name: `Builder ${String(index)}`, icon: 'cloud', color: 'graphite', isLocal: false,
    way: { kind: 'direct', host: `10.0.0.${String(index)}`, port: 7100, isSecure: false },
  }))
  const list = createSnapshotStore<readonly HostEntry[]>([
    { id: MAC, name: 'MacBook Pro', icon: 'laptop', color: 'sky', isLocal: true, way: isDesktop ? { kind: 'local' } : { kind: 'page', address: '127.0.0.1:4870' } },
    { id: MINI, name: 'Mac mini', icon: 'server', color: 'apricot', isLocal: false, way: { kind: 'ssh', target: 'mini' } },
    ...extra,
  ].slice(0, count) as readonly HostEntry[])
  const relabel = vi.fn((id: HostId, change: Partial<HostLook>) => {
    list.set(list.getSnapshot().map(host => host.id === id ? { ...host, ...change } : host))
  })
  const diagnostics = vi.fn((id: HostId) => Promise.resolve(`diagnostics of ${id}`))
  const sshNames = createSnapshotStore<readonly string[]>([])
  const describe = vi.fn((id: HostId) => Promise.resolve(COMPUTERS[id]!))
  ctx.provide('hosts', { local: MAC, list, connectable: [], sshNames, relabel, describe, diagnostics })
  const links = new Map<HostId, HostLink>([[MAC, own.link], [MINI, other.link]])
  ctx.provide('hostStatus', { local: own.link, of: (id: HostId) => links.get(id) })
  const reveal = vi.fn(() => Promise.resolve({ ok: true, value: { opened: true } }))
  ctx.provide('remote.desktopFiles' as never, {} as never)
  Object.assign(ctx.remote, { desktopFiles: { open: reveal } })
  const open = vi.fn()
  ctx.provide('settingsPanel', { open } as never)
  await runtime.declare({ [SETTINGS_PAGE_SLOT]: { kind: 'keyed', scope: 'root' }, [SETTINGS_HOST_SLOT]: { kind: 'single', scope: 'root' } })
  await runtime.mount({ apply, inject })
  const showHost = vi.fn()
  const showPage = async (hostId: HostId) => {
    runtime.renderSlot(SETTINGS_PAGE_SLOT, { hostId, close: () => {} }, { entryKey: SETTINGS_PAGES.hostOverview })
    await act(() => Promise.resolve())
  }
  const showSwitch = () => { runtime.renderSlot(SETTINGS_HOST_SLOT, { hostId: MAC, showHost }) }
  return { ctx, sessions, own, other, list, relabel, diagnostics, sshNames, reveal, open, restart, showHost, showPage, showSwitch }
}

const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }) }

function stubClipboard() {
  const writeText = vi.fn((_text: string) => Promise.resolve())
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }))
  onTestFinished(() => { vi.unstubAllGlobals() })
  return writeText
}

it('lists the hosts under the switch, turns to one, and leads to adding another', async () => {
  const { other, open, showHost, showSwitch } = await mount()
  showSwitch()
  act(() => { other.store.set({ state: 'failed', since: 0, atStart: false }) })
  const shown = button('Host: MacBook Pro, Connected')
  fireEvent.click(shown)
  const rows = screen.getAllByRole('menuitemradio')
  expect(rows.map(row => [row.textContent, row.getAttribute('aria-checked')])).toEqual([
    ['MacBook ProThis computer', 'true'], ['Mac miniSSH · miniUnreachable', 'false'],
  ])
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(rows[1]!)
  expect(showHost).toHaveBeenCalledExactlyOnceWith(MINI)
  fireEvent.click(shown)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add host…' }))
  expect(open).toHaveBeenCalledExactlyOnceWith(SETTINGS_PAGES.hostOverview)
  expect(document.activeElement).toBe(shown)
})

it('finds one of many hosts by its name or address', async () => {
  const { showSwitch } = await mount({ count: 12 })
  showSwitch()
  fireEvent.click(button(/^Host: /u))
  const field = screen.getByPlaceholderText('Find a host by name or address')
  fireEvent.change(field, { target: { value: '10.0.0.3' } })
  expect(screen.getAllByRole('menuitemradio').map(row => row.textContent)).toEqual(['Builder 3Direct · 10.0.0.3:7100Unreachable'])
  fireEvent.change(field, { target: { value: 'nowhere' } })
  expect(screen.getByText('No such host')).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'Add host…' })).toBeTruthy()
})

it('says what this computer is, renames it, and changes its picture and color', async () => {
  const { relabel, reveal, showPage } = await mount()
  await showPage(MAC)
  expect(screen.getByText('macOS 26.5 · Apple M4 Pro · 48 GB · OpenAtelier 0.1.0')).toBeTruthy()
  expect(screen.getByText('~/.oa/alpha')).toBeTruthy()
  fireEvent.click(button('Rename'))
  const field = screen.getByRole('textbox', { name: 'Host name' })
  fireEvent.change(field, { target: { value: 'Other' } })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(relabel).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(button('Rename'))
  fireEvent.click(button('Rename'))
  type('Host name', 'Work')
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(relabel).toHaveBeenLastCalledWith(MAC, { name: 'Work' })
  expect(screen.getByText('Work')).toBeTruthy()
  fireEvent.click(button('Change icon and color'))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'At home' }))
  fireEvent.click(button('Change icon and color'))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Color 6' }))
  expect(relabel.mock.calls.slice(1)).toEqual([[MAC, { icon: 'home' }], [MAC, { color: 'orchid' }]])
  fireEvent.click(button('Reveal in Finder'))
  expect(reveal).toHaveBeenCalledExactlyOnceWith({ path: '/Users/me/.oa/alpha', action: 'reveal' }, expect.any(AbortSignal))
})

it('names what a restart stops and restarts on the answer, or at once with nothing to stop', async () => {
  const { restart, sessions, showPage } = await mount()
  const chat = await sessions.add({ id: 'login' })
  await sessions.updateSummary(chat, { displayTitle: 'Fix the login', running: true })
  await showPage(MAC)
  fireEvent.click(button('Restart…'))
  const question = screen.getByRole('alertdialog', { name: 'Restart the host “MacBook Pro”?' })
  expect(question.textContent).toContain('Fix the login')
  expect(document.activeElement).toBe(within(question).getByRole('button', { name: 'Cancel' }))
  fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
  expect(restart).not.toHaveBeenCalled()
  await act(() => sessions.updateSummary(chat, { running: false }))
  fireEvent.click(button('Restart…'))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(restart).toHaveBeenCalledOnce()
  expect(screen.getByText('Closing the application…')).toBeTruthy()
})

it('keeps the page of a browser without a restart, and copies the path and the diagnostics', async () => {
  const { diagnostics, showPage } = await mount({ isDesktop: false })
  const writeText = stubClipboard()
  await showPage(MAC)
  expect(screen.getByText('The host of this page · 127.0.0.1:4870')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Restart…' })).toBeNull()
  fireEvent.click(button('Copy path'))
  await waitFor(() => { expect(writeText).toHaveBeenCalledWith('/Users/me/.oa/alpha') })
  expect(await screen.findByText('Path copied')).toBeTruthy()
  fireEvent.click(button('Copy'))
  await waitFor(() => { expect(writeText).toHaveBeenLastCalledWith('diagnostics of mac') })
  diagnostics.mockRejectedValueOnce(new Error('offline'))
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => { report.mockRestore() })
  fireEvent.click(button('Copy'))
  expect(await screen.findByText('The host did not answer; try again')).toBeTruthy()
})

it('counts down to the next try while its own host is away, and leaves the rows alone meanwhile', async () => {
  const { own, restart, showPage } = await mount()
  await showPage(MAC)
  act(() => { own.store.set({ state: 'reconnecting', since: Date.now(), attempt: 3, nextAt: Date.now() + 4000 }) })
  expect(screen.getByText('Reconnecting · attempt 3 in 4s')).toBeTruthy()
  expect(screen.getByText('~/.oa/alpha').closest('[inert]')).not.toBeNull()
  fireEvent.click(button('Try now'))
  expect(own.reconnect).toHaveBeenCalledOnce()
  fireEvent.click(button('Restart the host'))
  expect(restart).toHaveBeenCalledOnce()
})

it('shows another host as its own, and why it cannot be reached', async () => {
  const { other, showPage } = await mount()
  await showPage(MINI)
  expect(screen.getByText(/12 ms/u)).toBeTruthy()
  expect(screen.getByText('Linux')).toBeTruthy()
  expect(button('Copy path')).toBeTruthy()
  act(() => { other.store.set({ state: 'failed', since: 0, atStart: false, reason: 'refused', lastConnectedAt: 0 }) })
  expect(screen.getByRole('alert').textContent).toContain('OpenAtelier is not running there')
  expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull()
  fireEvent.click(button('Reconnect'))
  expect(other.reconnect).toHaveBeenCalledOnce()
})

it('checks what is typed for a new host, says that it cannot connect yet, and forgets it on closing', async () => {
  const { list, open, showPage, showSwitch } = await mount()
  const requests = vi.fn()
  vi.stubGlobal('fetch', requests)
  onTestFinished(() => { vi.unstubAllGlobals() })
  await showPage(MAC)
  showSwitch()
  const add = () => {
    fireEvent.click(button(/^Host: /u))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add host…' }))
    return screen.getByRole('dialog', { name: 'Add host' })
  }
  const dialog = add()
  expect(open).toHaveBeenCalled()
  expect(document.activeElement).toBe(screen.getByLabelText('Host'))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Connect' }))
  expect(screen.getByRole('alert').textContent).toBe('Enter the host')
  type('Host', '192.168.1.20')
  type('Port', '70000')
  fireEvent.keyDown(screen.getByLabelText('Port'), { key: 'Enter' })
  expect(screen.getByRole('alert').textContent).toBe('The port has to be between 1 and 65535')
  type('Port', '7100')
  type('Passwordoptional', 'secret')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Connect' }))
  expect(within(dialog).getByRole('status').textContent).toBe('Other computers cannot be connected to yetWhat you entered is not saved')
  fireEvent.click(screen.getByRole('tab', { name: 'SSH' }))
  expect(within(dialog).queryByRole('status')).toBeNull()
  expect(screen.queryByText('In your SSH configuration')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Direct' }))
  expect(screen.getByLabelText<HTMLInputElement>('Host').value).toBe('192.168.1.20')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(list.getSnapshot()).toHaveLength(2)
  expect(requests).not.toHaveBeenCalled()
  expect(JSON.stringify(localStorage)).not.toContain('secret')
  add()
  expect(screen.getByLabelText<HTMLInputElement>('Host').value).toBe('')
})

it('offers no SSH on a web page, and the names of the SSH configuration where something reads them', async () => {
  const web = await mount({ isDesktop: false })
  await web.showPage(MAC)
  web.showSwitch()
  fireEvent.click(button(/^Host: /u))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add host…' }))
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Direct', 'Pairing link'])
})

it('fills in a name of the SSH configuration', async () => {
  const { sshNames, showPage, showSwitch } = await mount()
  sshNames.set(['office', 'nas'])
  await showPage(MAC)
  showSwitch()
  fireEvent.click(button(/^Host: /u))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add host…' }))
  fireEvent.click(screen.getByRole('tab', { name: 'SSH' }))
  fireEvent.click(button('nas'))
  expect(screen.getByLabelText<HTMLInputElement>('SSH host').value).toBe('nas')
})
