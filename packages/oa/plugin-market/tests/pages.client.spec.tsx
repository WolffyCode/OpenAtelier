// @vitest-environment jsdom
/** The two plugin pages as the user has them: what they list, what a press asks of the Host, and what opens over them. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { HostId, HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import type { InspectedPackage, MarketFrame, MarketPlugin, MarketState } from '../src/types.ts'
import type { PageEntries } from '../src/client/failures.ts'
import * as pluginMarket from '../src/client/index.ts'

vi.mock('@openatelier/plugin-market/remote', () => ({ default: {} }))

/** Everything watched counts as near what is seen. */
class NearObserver {
  constructor(private readonly report: IntersectionObserverCallback) {}
  observe(target: Element): void {
    queueMicrotask(() => { act(() => { this.report([{ target, isIntersecting: true } as never], this as never) }) })
  }
  disconnect(): void { /* Nothing is held. */ }
}

const EMPTY: MarketState = { plugins: [], list: { state: 'fresh', fetchedAt: Date.now() }, officialCount: 0, addedLists: [], jobs: [] }

function pluginNamed(id: string, more: Partial<MarketPlugin> = {}): MarketPlugin {
  return {
    id, title: id, description: `About ${id}`, category: 'cards', origin: 'official', author: 'WolffyCode', source: `https://github.com/plugins/${id}`, listName: 'A list',
    adds: [], isDesktopOnly: false, releases: [{ version: '1.0.0', notes: [] }], offered: { version: '1.0.0', size: 2000 }, ...more,
  }
}

const installedAs = (version: string, more: Partial<NonNullable<MarketPlugin['installed']>> = {}) => ({ installed: { version, isEnabled: true, installedAt: 1, ...more } })

/** The Host's end of the stream of states. */
function stateStream(first: MarketState) {
  const waiting: MarketFrame[] = [{ type: 'baseline', value: first }]
  let wake: (() => void) | undefined
  return {
    send: (value: Partial<MarketState>): void => {
      waiting.push({ type: 'change', value })
      wake?.()
    },
    follow: async function* (signal: AbortSignal): AsyncIterable<MarketFrame> {
      signal.addEventListener('abort', () => { wake?.() })
      while (!signal.aborted) {
        const next = waiting.shift()
        if (next === undefined) await new Promise<void>((resolve) => { wake = resolve })
        else yield next
      }
    },
  }
}

async function openPage(state: Partial<MarketState>, page: string = SETTINGS_PAGES.uiPluginsMarket) {
  vi.stubGlobal('IntersectionObserver', NearObserver)
  onTestFinished(() => { vi.unstubAllGlobals() })
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots, remote } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  slots.installLocale(locale)
  const host = stateStream({ ...EMPTY, ...state })
  const noPlugin: InspectedPackage = { scripts: [], refusal: { kind: 'not-plugin' } }
  const done = () => Promise.resolve({ ok: true as const, value: undefined })
  const asked = {
    check: vi.fn(done), installListed: vi.fn(done), installInspected: vi.fn(done), retry: vi.fn(done), cancel: vi.fn(done),
    uninstall: vi.fn(done),
    setEnabled: vi.fn(done), reportBroken: vi.fn(done), removeList: vi.fn(done),
    addList: vi.fn(() => Promise.resolve({ ok: true as const, value: 'unreadable' as const })),
    inspect: vi.fn((_path: string): Promise<{ ok: true; value: InspectedPackage }> => Promise.resolve({ ok: true, value: noPlugin })),
  }
  vi.spyOn(remote, '$mount').mockResolvedValue(() => Promise.resolve())
  remote.provideNamespaces({ oaPluginMarket: { ...asked, follow: (signal: AbortSignal) => host.follow(signal) } })
  const icons = new PluginIconRegistry()
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const failures = createSnapshotStore<ReturnType<PageEntries['state']['getSnapshot']>>({ syncing: false, failures: [] })
  const retryEntries = vi.fn(() => Promise.resolve())
  const unmark = vi.fn()
  const markPage = vi.fn((_pageId: string, _label: () => string, _count?: unknown) => unmark)
  const open = vi.fn()
  const pick = vi.fn((_request: unknown) => Promise.resolve<{ paths: readonly string[] } | undefined>({ paths: ['/tmp/a.tgz'] }))
  ctx.provide('pluginIcons', icons)
  ctx.provide('hostStatus', { local: { status: link, reconnect: () => {} }, of: () => undefined } as never)
  ctx.provide('modules', { entries: { state: failures, retry: retryEntries } } as never)
  ctx.provide('settingsPanel', { open, markPage, hasPage: () => true } as never)
  ctx.provide('canvas', { countCardsOf: () => 2 } as never)
  ctx.provide('filePicker', { pick } as never)
  await runtime.declare({ 'oa.settings.page': { kind: 'keyed', scope: 'root' }, 'oa.settings.foot': { kind: 'keyed', scope: 'root' } })
  await runtime.mount(pluginMarket)
  runtime.renderSlot('oa.settings.page', { hostId: 'host' as HostId, close: () => {} }, { entryKey: page })
  runtime.renderSlot('oa.settings.foot', {}, { entryKey: SETTINGS_PAGES.uiPluginsMarket })
  await waitFor(() => { expect(document.querySelector('[data-oa-plugin]')).not.toBeNull() })
  return { ...asked, host, icons, link, failures, retryEntries, markPage, unmark, open, pick }
}

function card(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-oa-plugin="${id}"]`)
  if (found === null) throw new TypeError(`There is no card of ${id}`)
  return found
}

const press = (name: string | RegExp, where: HTMLElement = document.body): void => { fireEvent.click(within(where).getByRole('button', { name })) }
const listed = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('[data-oa-plugin]')].map(element => element.dataset.oaPlugin)

it('installs an official plugin at a press, and opens a personal one first', async () => {
  const { installListed } = await openPage({ plugins: [pluginNamed('notes'), pluginNamed('clock', { origin: 'personal' })] })
  press('Install', card('notes'))
  expect(installListed).toHaveBeenCalledExactlyOnceWith('notes')
  press('Install', card('clock'))
  const dialog = screen.getByRole('dialog', { name: 'clock' })
  expect(dialog.textContent).toContain('Not signed by us')
  expect(installListed).toHaveBeenCalledOnce()
  press('Install', dialog)
  expect(installListed).toHaveBeenLastCalledWith('clock')
})

it('lists what comes with the application last, with nothing to install or remove', async () => {
  await openPage({ plugins: [pluginNamed('notes')] })
  expect(listed()[0]).toBe('notes')
  expect(listed()).toHaveLength(12)
  const canvas = card('@openatelier/canvas')
  expect(within(canvas).queryByRole('button', { name: /Install|Remove/ })).toBeNull()
  fireEvent.click(within(canvas).getAllByRole('button')[0] ?? canvas)
  expect(within(screen.getByRole('dialog')).queryByRole('switch')).toBeNull()
  expect(within(screen.getByRole('dialog')).queryByRole('button', { name: /Remove/ })).toBeNull()
})

it('finds by name, use and author, and says when nothing is found', async () => {
  await openPage({ plugins: [pluginNamed('notes'), pluginNamed('clock', { author: 'Mira' })] })
  const field = screen.getByRole('searchbox')
  fireEvent.change(field, { target: { value: 'mira' } })
  expect(listed()).toEqual(['clock'])
  fireEvent.change(field, { target: { value: 'nothing like this' } })
  expect(listed()).toEqual([])
  expect(document.body.textContent).toContain('nothing like this')
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(listed()).toHaveLength(12)
})

it('comes to the last of a long list without a page to turn', async () => {
  const plugins = Array.from({ length: 60 }, (_unused, index) => pluginNamed(`plugin-${String(index)}`))
  await openPage({ plugins })
  await waitFor(() => { expect(listed()).toHaveLength(71) })
  expect(new Set(listed()).size).toBe(71)
})

it('shows a job on its card, lets it be cancelled, and says why it failed', async () => {
  const { host, cancel, retry } = await openPage({ plugins: [pluginNamed('notes')], jobs: [{ id: 'notes', kind: 'install', phase: 'downloading', percent: 40, canCancel: true }] })
  expect(within(card('notes')).getByRole('status').textContent).toContain('40%')
  press('Cancel', card('notes'))
  expect(cancel).toHaveBeenCalledExactlyOnceWith('notes')
  host.send({ jobs: [{ id: 'notes', kind: 'install', phase: 'failed', failure: 'mismatch', canCancel: false }] })
  await waitFor(() => { expect(within(card('notes')).getByRole('button', { name: 'Try again' })).toBeTruthy() })
  press('Try again', card('notes'))
  expect(retry).toHaveBeenCalledExactlyOnceWith('notes', false)
})

it('shows the commands of a package before they are agreed to', async () => {
  const { retry } = await openPage({
    plugins: [pluginNamed('notes')], jobs: [{ id: 'notes', kind: 'install', phase: 'failed', failure: 'scripts', detail: 'node setup.js', canCancel: false }],
  })
  press('Try again', card('notes'))
  expect(retry).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: 'notes' })
  expect(within(dialog).getByText('node setup.js')).toBeTruthy()
  fireEvent.click(within(dialog).getAllByRole('button').find(button => button.dataset.primary !== undefined) ?? dialog)
  expect(retry).toHaveBeenCalledExactlyOnceWith('notes', true)
})

it('asks before removing, and deletes what the plugin kept only when that is ticked', async () => {
  const { uninstall } = await openPage({ plugins: [pluginNamed('notes', installedAs('1.0.0', { keeps: 'the notes' }))] }, SETTINGS_PAGES.uiPluginsInstalled)
  const ask = (): HTMLElement => {
    press('notes', card('notes'))
    press('Remove…', screen.getByRole('dialog', { name: 'notes' }))
    return screen.getByRole('alertdialog')
  }
  expect(ask().textContent).toContain('2')
  press('Remove', screen.getByRole('alertdialog'))
  expect(uninstall).toHaveBeenLastCalledWith('notes', false)
  fireEvent.click(within(ask()).getByRole('checkbox'))
  press('Remove', screen.getByRole('alertdialog'))
  expect(uninstall).toHaveBeenLastCalledWith('notes', true)
})

it('tells what each version changed and installs none of them', async () => {
  const { installListed } = await openPage({ plugins: [pluginNamed('notes', {
    ...installedAs('1.0.0', { update: '1.1.0' }), releases: [{ version: '1.1.0', notes: ['Larger letters'] }, { version: '1.0.0', notes: [] }],
  })] })
  press('notes', card('notes'))
  const dialog = screen.getByRole('dialog', { name: 'notes' })
  press('Version: 1.0.0', dialog)
  fireEvent.click(screen.getByRole('menuitemradio', { name: /1\.1\.0/ }))
  expect(within(dialog).getByText('Larger letters')).toBeTruthy()
  expect(installListed).not.toHaveBeenCalled()
  press('Update to 1.1.0', dialog)
  expect(installListed).toHaveBeenCalledExactlyOnceWith('notes')
})

it('moves the switch at once and tells the Host', async () => {
  const { setEnabled } = await openPage({ plugins: [pluginNamed('notes', installedAs('1.0.0'))] }, SETTINGS_PAGES.uiPluginsInstalled)
  const toggle = within(card('notes')).getByRole('switch')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await waitFor(() => { expect(setEnabled).toHaveBeenCalledExactlyOnceWith('notes', false) })
})

it('marks the page with what is newer, and with what went wrong before that', async () => {
  const { host, markPage, unmark } = await openPage({ plugins: [pluginNamed('notes', installedAs('1.0.0', { update: '1.1.0' }))] })
  expect(markPage).toHaveBeenLastCalledWith(SETTINGS_PAGES.uiPlugins, expect.any(Function), { value: 1, isBad: false })
  const broken = installedAs('1.0.0', { isEnabled: false, problem: { kind: 'broken', message: 'x' } })
  host.send({ plugins: [pluginNamed('notes', installedAs('1.0.0', { update: '1.1.0' })), pluginNamed('clock', broken)] })
  await waitFor(() => {
    expect(markPage).toHaveBeenLastCalledWith(SETTINGS_PAGES.uiPlugins, expect.any(Function), { value: 1, isBad: true })
  })
  expect(unmark).toHaveBeenCalledOnce()
})

it('takes back that a plugin can be used when its part here then fails', async () => {
  const { host, failures, retryEntries, reportBroken } = await openPage({ plugins: [pluginNamed('notes')] })
  host.send({ plugins: [pluginNamed('notes', installedAs('1.0.0'))], lastDone: { sequence: 1, id: 'notes', kind: 'install', title: 'notes', version: '1.0.0' } })
  const said = (): string => [...document.querySelectorAll('[role="status"]')].map(element => element.textContent).join(' ')
  await waitFor(() => { expect(said()).toContain('notes') })
  act(() => { failures.set({ syncing: false, failures: [{ id: 'notes', message: 'cannot draw' }] }) })
  await waitFor(() => { expect(reportBroken).toHaveBeenCalledExactlyOnceWith('notes', 'cannot draw') })
  expect(retryEntries).toHaveBeenCalledOnce()
  host.send({ plugins: [pluginNamed('notes', installedAs('1.0.0', { isEnabled: false, problem: { kind: 'broken', message: 'cannot draw' } }))] })
  await waitFor(() => { expect(said()).not.toContain('notes') })
})

it('gives the icon of an installed plugin to everybody', async () => {
  const { host, icons } = await openPage({ plugins: [pluginNamed('notes', { ...installedAs('1.0.0'), icon: { glyph: 'lucide/clock', color: 'apricot' } })] })
  expect(icons.of('notes')).toEqual({ glyph: 'lucide/clock', color: 'apricot' })
  host.send({ plugins: [pluginNamed('notes')] })
  await waitFor(() => { expect(icons.has('notes')).toBe(false) })
})

it('says what a chosen file is when it is no plugin, and installs one only after its page was seen', async () => {
  const { inspect, installInspected } = await openPage({ plugins: [pluginNamed('notes')] })
  const choose = (): void => {
    press('Add')
    fireEvent.click(screen.getAllByRole('menuitem')[0] ?? document.body)
  }
  choose()
  expect(await screen.findByRole('dialog', { name: /not a plugin/ })).toBeTruthy()
  press('Close')
  inspect.mockResolvedValueOnce({ ok: true, value: { plugin: { ...pluginNamed('todo'), origin: 'personal' }, scripts: ['node setup.js'], ticket: 'ticket-1' } })
  choose()
  const dialog = await screen.findByRole('dialog', { name: 'todo' })
  expect(within(dialog).getByText('node setup.js')).toBeTruthy()
  expect(installInspected).not.toHaveBeenCalled()
  press('Install', dialog)
  expect(installInspected).toHaveBeenCalledExactlyOnceWith('ticket-1')
})

it('says when the list is out of reach, and offers nothing of it to install', async () => {
  const { check } = await openPage({ plugins: [pluginNamed('notes')], list: { state: 'kept', fetchedAt: 1000 } })
  expect(within(card('notes')).getByRole('button', { name: 'Install' }).hasAttribute('disabled')).toBe(true)
  press('Try again')
  expect(check).toHaveBeenLastCalledWith(true)
})

it('lets nothing be changed while the Host is away', async () => {
  const { link } = await openPage({ plugins: [pluginNamed('notes')] })
  act(() => { link.set({ state: 'reconnecting', since: 0 } as never) })
  expect(card('notes').closest('[inert]')).not.toBeNull()
})

it('says that an address is no list', async () => {
  const { addList } = await openPage({ plugins: [pluginNamed('notes')] })
  press('Manage lists')
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' https://example.com ' } })
  press('Add', dialog)
  expect(await within(dialog).findByRole('alert')).toBeTruthy()
  expect(addList).toHaveBeenCalledExactlyOnceWith('https://example.com')
})
