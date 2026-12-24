// @vitest-environment jsdom
/** The settings as the user has them: the gear, the keys, the tree, the page shown and the first-run steps. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { ShortcutCatalogEntry, ShortcutCommand, ShortcutCommandId, ShortcutGesture } from '@deepseek-ai/dsh-client-shortcuts/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostEntry, HostId } from '@openatelier/hosts/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'
import { SETTINGS_PAGES } from '../src/contract.ts'
import { apply, inject } from '../src/client/index.ts'

const HOST_ID = 'host-1' as HostId
const OTHER_ID = 'host-2' as HostId
const hostNamed = (id: HostId, name: string): HostEntry => ({
  id, name, icon: 'laptop', color: 'sky', isLocal: id === HOST_ID, way: { kind: 'local' },
})

type ModalKeys = (gesture: ShortcutGesture) => (() => void) | undefined

beforeEach(() => {
  window.localStorage.clear()
  // jsdom plays no animations: the panel has none to wait for as it leaves.
  Element.prototype.getAnimations = () => []
})

async function mountPanel(allowed = true) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx, slots } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  ctx.provide('pluginIcons', new PluginIconRegistry())
  slots.installLocale(locale)
  const unregister = vi.fn()
  const register = vi.fn((_command: ShortcutCommand) => unregister)
  const registerModalKeys = vi.fn((_modal: string, _keys: ModalKeys) => () => {})
  const catalog = createSnapshotStore<readonly ShortcutCatalogEntry[]>([openEntry(['⌘', ','])])
  ctx.provide('shortcuts', { register, registerModalKeys, catalog, platform: 'macos' } as never)
  const hosts = createSnapshotStore<readonly HostEntry[]>([hostNamed(HOST_ID, 'Studio Mac'), hostNamed(OTHER_ID, 'Mac mini')])
  ctx.provide('hosts', { local: HOST_ID, list: hosts } as never)
  const grant = vi.spyOn(ctx.remoteAccess, 'whenAccess')
  if (!allowed) grant.mockImplementation(() => () => {})
  await runtime.declare({
    'oa.shell.bar.button': { kind: 'list', scope: 'root' },
    'shell.overlay': { kind: 'list', scope: 'root' },
  })
  const plugin = await runtime.mount({ apply, inject })
  runtime.renderSlot('oa.shell.bar.button', { edge: 'top' })
  runtime.renderSlot('shell.overlay', {})
  return { ctx, runtime, plugin, register, registerModalKeys, unregister, grant, catalog, hosts }
}

/** The catalog row of the open command, bound to the given keys. */
function openEntry(keys: readonly string[]): ShortcutCatalogEntry {
  return {
    id: 'settings.open' as ShortcutCommandId, label: 'Open settings', aliases: [], keys, aria: undefined,
    binding: null, modified: false, conflicts: [], issue: null,
  }
}

/** List a page under Appearance, which has rows of its own. */
const addSamplesPage = (ctx: Awaited<ReturnType<typeof mountPanel>>['ctx']) => {
  onTestFinished(ctx.settingsPanel.registerPage({ id: 'samples', parent: SETTINGS_PAGES.appearance, label: () => 'Samples' }))
}
const openPanel = () => { fireEvent.click(screen.getByRole('button', { name: 'Settings' })) }
const panel = () => screen.getByRole('dialog', { name: 'Settings' })
const row = (name: string) => within(panel()).getByRole('treeitem', { name })
const isShown = (name: string) => within(panel()).queryByRole('treeitem', { name }) !== null
/** What stands over the page: its name alone, or the steps of the path to it without the arrows between them. */
const heading = () => {
  const title = within(panel()).queryByRole('heading', { level: 2 })
  return title === null ? within(panel()).getAllByRole('listitem').map(step => step.textContent) : title.textContent
}
const content = () => panel().querySelector('[data-oa-settings-page]')
const gone = () => waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
const press = (key: string) => { fireEvent.keyDown(document.activeElement ?? document.body, { key }) }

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

it('opens on a blank general page, turns pages, and comes back to the last one', async () => {
  const { ctx } = await mountPanel()
  addSamplesPage(ctx)
  openPanel()
  expect(panel().getAttribute('aria-modal')).toBe('true')
  expect(panel().dataset.shortcutModal).toBe('settings')
  expect(document.activeElement).toBe(row('General'))
  expect(heading()).toBe('General')
  expect(content()?.textContent).toBe('')
  fireEvent.click(row('Samples'))
  expect(row('Samples').getAttribute('aria-selected')).toBe('true')
  expect(heading()).toEqual(['System', 'Appearance', 'Samples'])
  fireEvent.click(within(panel()).getByRole('button', { name: 'Appearance' }))
  expect(heading()).toBe('Appearance')
  fireEvent.click(within(panel()).getByRole('button', { name: 'Back to canvas' }))
  await gone()
  openPanel()
  expect(row('Appearance').getAttribute('aria-selected')).toBe('true')
})

it('turns the host pages to another host and back when that one is gone, and folds nothing by the switch', async () => {
  const { runtime, hosts } = await mountPanel()
  act(() => {
    runtime.slots.register({ name: 'oa.settings.host' }, ({ hostId, showHost }) =>
      <button onClick={() => { showHost(hostId === HOST_ID ? OTHER_ID : HOST_ID) }}>{hostId}</button>)
    runtime.slots.register({ name: 'oa.settings.page', key: SETTINGS_PAGES.agentPluginsInstalled }, ({ hostId }) => <p>{hostId}</p>)
  })
  openPanel()
  const hostSwitch = () => within(row('Host')).getByRole('button')
  fireEvent.click(hostSwitch())
  expect(heading()).toBe('Overview')
  expect(row('Host').getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(hostSwitch(), { key: 'ArrowLeft' })
  expect(row('Host').getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(row('Agent plugins'))
  expect(heading()).toEqual(['Host · Mac mini', 'Agent plugins', 'Installed'])
  expect(content()?.textContent).toBe(OTHER_ID)
  act(() => { hosts.set([hostNamed(HOST_ID, 'Renamed')]) })
  expect(heading()).toEqual(['Host · Renamed', 'Agent plugins', 'Installed'])
  expect(content()?.textContent).toBe(HOST_ID)
})

it('folds by the arrow of a page and by a group, and keeps the page shown', async () => {
  const { ctx } = await mountPanel()
  addSamplesPage(ctx)
  openPanel()
  const arrow = row('Appearance').firstElementChild
  if (arrow === null) throw new Error('no arrow')
  fireEvent.click(arrow)
  expect(row('Appearance').getAttribute('aria-expanded')).toBe('false')
  expect(isShown('Samples')).toBe(false)
  fireEvent.click(row('Components'))
  expect(isShown('File tree')).toBe(false)
  expect(heading()).toBe('General')
})

it('walks the tree by the keyboard', async () => {
  const { ctx } = await mountPanel()
  addSamplesPage(ctx)
  openPanel()
  press('ArrowDown')
  expect(document.activeElement).toBe(row('Notifications'))
  press('ArrowDown')
  press('ArrowDown')
  press('ArrowRight')
  expect(document.activeElement).toBe(row('Samples'))
  press('ArrowLeft')
  expect(document.activeElement).toBe(row('Appearance'))
  press('ArrowLeft')
  expect(isShown('Samples')).toBe(false)
  press('ArrowRight')
  press('ArrowRight')
  press('Enter')
  expect(heading()).toEqual(['System', 'Appearance', 'Samples'])
  press('Home')
  press(' ')
  expect(isShown('General')).toBe(false)
  press('End')
  expect(document.activeElement).toBe(within(panel()).getAllByRole('treeitem').at(-1))
})

it('finds a page by its name, and lets Escape clear the search before it closes', async () => {
  const { registerModalKeys } = await mountPanel()
  openPanel()
  const [modal, keys] = registerModalKeys.mock.calls[0]!
  expect(modal).toBe('settings')
  const gesture = {
    code: 'KeyF', meta: true, control: false, alt: false, shift: false, repeat: false, composing: false, defaultPrevented: false,
  }
  expect(keys({ ...gesture, shift: true })).toBeUndefined()
  act(() => { keys(gesture)?.() })
  const field = within(panel()).getByRole('searchbox', { name: 'Search settings' })
  expect(document.activeElement).toBe(field)
  fireEvent.change(field, { target: { value: 'model' } })
  expect(within(panel()).getAllByRole('treeitem').map(item => item.getAttribute('aria-label'))).toEqual(['Host', 'Models and CLIs'])
  expect(row('Models and CLIs').querySelector('mark')?.textContent).toBe('Model')
  press('Enter')
  expect(heading()).toBe('Models and CLIs')
  expect(document.activeElement).toBe(row('Models and CLIs'))
  expect(isShown('About')).toBe(true)
  fireEvent.change(field, { target: { value: 'proxy' } })
  expect(within(panel()).getByRole('status').textContent).toBe('No results for “proxy”')
  field.focus()
  press('Escape')
  expect((field as HTMLInputElement).value).toBe('')
  press('Escape')
  await gone()
})

it('draws the page a plugin lists and fills, with the host shown and the way to close', async () => {
  const { ctx, runtime } = await mountPanel()
  act(() => {
    ctx.settingsPanel.registerPage({ id: 'fixture', group: 'components', look: { icon: 'g-note' }, label: () => 'Fixture' })
    runtime.slots.register({ name: 'oa.settings.page', key: 'fixture' }, ({ hostId, close }) => <button onClick={close}>{hostId}</button>)
    ctx.settingsPanel.open('fixture')
  })
  fireEvent.click(within(content() as HTMLElement).getByText(HOST_ID))
  await gone()
})

it('goes to a page the tree does not list from the page over it and from the search', async () => {
  const { ctx } = await mountPanel()
  act(() => {
    ctx.settingsPanel.registerPage({ id: 'about.works', parent: 'about', isUnlisted: true, label: () => 'Works used' })
    ctx.settingsPanel.open('about.works')
  })
  expect(heading()).toEqual(['System', 'About', 'Works used'])
  expect(isShown('Works used')).toBe(false)
  expect(row('About').getAttribute('aria-selected')).toBe('true')
  expect(row('About').getAttribute('aria-expanded')).toBeNull()
  fireEvent.click(row('General'))
  fireEvent.change(within(panel()).getByRole('searchbox'), { target: { value: 'works' } })
  fireEvent.click(row('Works used'))
  expect(content()?.getAttribute('data-oa-settings-page')).toBe('about.works')
})

it('puts a dot on a page and on the gear while something waits there', async () => {
  const { ctx } = await mountPanel()
  let release = () => {}
  act(() => { release = ctx.settingsPanel.markPage('about', () => 'New version') })
  fireEvent.click(screen.getByRole('button', { name: 'Settings, New version' }))
  expect(within(row('About')).getByRole('img', { name: 'New version' })).toBeTruthy()
  act(() => { release() })
  expect(within(row('About')).queryByRole('img')).toBeNull()
  expect(screen.getByRole('button', { name: 'Settings', hidden: true })).toBeTruthy()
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
  expect(panel()).toBeTruthy()
  const toggle = resolve('settings')
  if (toggle.status !== 'handled') throw new Error('Settings toggle unavailable')
  act(() => { toggle.run() })
  await gone()
  openPanel()
  await plugin.dispose()
  expect(unregister).toHaveBeenCalledTimes(1)
  expect(ctx.get('settingsPanel')).toBeUndefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

it('takes neither presses nor keys while it leaves', async () => {
  let finish = () => {}
  const finished = new Promise<void>((resolve) => { finish = resolve })
  await mountPanel()
  openPanel()
  Element.prototype.getAnimations = () => [{ finished } as never]
  press('Escape')
  const leaving = screen.getByRole('dialog', { name: 'Settings' })
  expect(leaving.closest('[inert]')).not.toBeNull()
  expect(leaving.getAttribute('aria-modal')).toBeNull()
  expect(leaving.dataset.shortcutModal).toBeUndefined()
  finish()
  await gone()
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
  openPanel()
  await sessions.updateSummary(sessionId, { blank: true })
  // Settings opened while the window was still loading stay; onboarding begins once they are closed.
  expect(content()).not.toBeNull()
  expect(screen.queryByText('Configure')).toBeNull()
  press('Escape')
  await gone()
  fireEvent.click(screen.getByText('Configure'))
  expect(screen.getByText('Last')).toBeTruthy()
  expect(content()?.getAttribute('data-oa-settings-page')).toBe(SETTINGS_PAGES.models)
  await sessions.updateSummary(sessionId, { blank: false })
  expect(screen.queryByText('Last')).toBeNull()
  const ready = sessions.list.getSnapshot()
  act(() => {
    sessions.list.set({ ...ready, phase: 'pending' })
    commandInstance.set(undefined)
  })
  expect(screen.queryByText('Configure')).toBeNull()
  act(() => { sessions.list.set(ready) })
  expect(screen.queryByText('Configure')).toBeNull()
  press('Escape')
  await gone()
  expect(screen.getByText('Configure')).toBeTruthy()
})
